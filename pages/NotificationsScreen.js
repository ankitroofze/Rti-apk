import { smartGoBack } from '../utils/smartBack';
import { useQuickMenuRedirect } from '../utils/useQuickMenuRedirect';
import ModuleAndroidHeader from '../components/ModuleAndroidHeader';
import ModuleWebHeader from '../components/Modulewebheader';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Platform,
  SafeAreaView,
  ScrollView,

  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { Text } from '../components/LocalizedText';
import { Feather } from '@expo/vector-icons';
import DateTimePicker from '@react-native-community/datetimepicker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { useToast } from '../components/ui/ToastProvider';
import styles, { C } from '../styles/NotificationsStyles';
import { UserStore } from '../store/UserStore';
import { navigateFromNotification } from '../utils/Notificationnavigation';
import { subscribePushEvents, refreshBadge } from '../utils/Pushnotifications';
import useLiveRefresh from '../utils/useLiveRefresh';
import { useTheme } from '../contexts/ThemeContext';

const getNotificationAccent = (item = {}) => {
  const haystack = `${item.title || ''} ${item.message || ''}`.toLowerCase();

  // NEW: distinct accent for lead-form submission notifications
  if (item.type === 'lead_form_submission' || haystack.includes('lead form')) {
    return { icon: 'clipboard', tint: '#7c3aed', bg: '#f5f3ff', border: '#ddd6fe' };
  }
  if (haystack.includes('wallet') || haystack.includes('bonus') || haystack.includes('credited')) {
    return { icon: 'credit-card', tint: '#059669', bg: '#ecfdf5', border: '#a7f3d0' };
  }
  if (haystack.includes('profile') || haystack.includes('account')) {
    return { icon: 'user', tint: '#2563eb', bg: '#eff6ff', border: '#bfdbfe' };
  }
  if (haystack.includes('plan') || haystack.includes('subscription') || haystack.includes('upgrade')) {
    return { icon: 'star', tint: '#d97706', bg: '#fffbeb', border: '#fde68a' };
  }

  return {
    icon: 'bell',
    tint: Platform.OS === 'web' ? '#E07020' : '#FF2D78',
    bg: Platform.OS === 'web' ? '#fff3e8' : '#fff0f5',
    border: Platform.OS === 'web' ? '#ffd4a8' : '#ffc3d8',
  };
};

const getNotificationSortValue = (item = {}) => {
  const unreadBoost = String(item.status || '').toLowerCase() === 'unread' ? 1e13 : 0;
  const dateValue = new Date(item.date || 0).getTime();
  const idValue = Number(String(item.id || '').replace(/\D/g, '')) || 0;
  const base = Number.isFinite(dateValue) && dateValue > 0 ? dateValue : idValue;
  return unreadBoost + base;
};

const formatNotificationDate = (value) => {
  const date = new Date(value || 0);
  if (!Number.isFinite(date.getTime())) return String(value || '');
  return date.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
};

const localDateKey = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

// Web-only: wraps scroll content to center it at max 640px
const WebContentWrapper = ({ children, isMobile }) => {
  if (Platform.OS !== 'web') return children;
  return (
    <View
      style={{
        width: '100%',
        maxWidth: isMobile ? '100%' : 950,
        alignSelf: 'center',
        paddingHorizontal: isMobile ? 16 : 24,
      }}
    >
      {children}
    </View>
  );
};

export default function NotificationsScreen({ navigation }) {
  const { isDark, theme } = useTheme();
  const nativeDark = Platform.OS !== 'web' && isDark;
  const darkSurface = nativeDark ? { backgroundColor: theme.card, borderColor: theme.cardBorder } : null;
  const darkText = nativeDark ? { color: theme.text } : null;
  const darkSecondary = nativeDark ? { color: theme.textSecondary } : null;
  const redirectingToSidebar = useQuickMenuRedirect(navigation, 'Notifications');
  const { width: windowWidth } = useWindowDimensions();
  const isMobileWeb = Platform.OS === 'web' && windowWidth <= 760;
  const insets = useSafeAreaInsets();
  // Android / iOS phone (chhoti screen) par hero + stats compact layout me
  const isCompact = Platform.OS !== 'web' && windowWidth < 600;
  const { showToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [dateFilter, setDateFilter] = useState('');
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [notificationData, setNotificationData] = useState({
    currentUser: null,
    items: [],
    unreadCount: 0,
    readCount: 0,
    hasMore: false,
    nextCursor: null,
  });
  const [loadingMore, setLoadingMore] = useState(false);
  const [deletingRows, setDeletingRows] = useState(new Map());
  const pendingDeletes = useRef(new Set());
  const deleteVersion = useRef(0);

  // Silent refresh me "Load more" se khule purane items na girein: fresh pehla page + purane items jo us page me nahi
  const mergeFresh = (prev, data) => {
    if (!prev || !Array.isArray(prev.items) || prev.items.length <= data.items.length) return data;
    const ids = new Set(data.items.map((i) => i.id));
    return {
      ...data,
      items: [...data.items, ...prev.items.filter((i) => !ids.has(i.id))],
      hasMore: prev.hasMore,
      nextCursor: prev.nextCursor,
    };
  };

  const loadNotifications = useCallback(async ({ silent = false } = {}) => {
    const version = deleteVersion.current;
    if (!silent) setLoading(true);
    const data = await UserStore.getNotificationsSummary();
    if (!silent) setLoading(false);
    if (version !== deleteVersion.current || pendingDeletes.current.size) return;

    if (!data) {
      if (!silent) navigation.replace('Login');
      return;
    }
    setNotificationData((prev) => (silent ? mergeFresh(prev, data) : data));
    if (silent) refreshBadge();
  }, [navigation]);

  // ✅ Naya notification aaye to list + badge apne aap update (push na aaye tab bhi) — har 30 sec,
  // aur app foreground par aate hi. Focus par pehle se load hota hai.
  useLiveRefresh(loadNotifications, { intervalMs: 30000, runOnFocus: false });

  useFocusEffect(
    useCallback(() => {
      loadNotifications();
    }, [loadNotifications])
  );

  // When a foreground push arrives, silently refresh the list
  useEffect(() => {
    const unsub = subscribePushEvents(() => loadNotifications({ silent: true }));
    return () => unsub?.();
  }, [loadNotifications]);

  const handleLoadMore = async () => {
    if (loadingMore || !notificationData.hasMore) return;
    const version = deleteVersion.current;
    setLoadingMore(true);
    const res = await UserStore.getMoreNotifications(notificationData.nextCursor);
    setLoadingMore(false);
    if (!res.ok) { showToast(res.message || 'Unable to load more.', 'error'); return; }
    if (version !== deleteVersion.current || pendingDeletes.current.size) return;
    setNotificationData((prev) => {
      const seen = new Set(prev.items.map((i) => i.id));
      const fresh = res.items.filter((i) => !seen.has(i.id));
      return {
        ...prev,
        items: [...prev.items, ...fresh],
        readCount: prev.readCount + fresh.filter((i) => i.status !== 'Unread').length,
        hasMore: res.hasMore,
        nextCursor: res.nextCursor,
      };
    });
  };

  const handleMarkAllRead = async () => {
    const result = await UserStore.markAllNotificationsRead();
    if (!result.ok) { showToast(result.message, 'error'); return; }
    await loadNotifications();
    refreshBadge();
  };

  const handleDelete = async (itemId) => {
    if (pendingDeletes.current.has(itemId)) return;
    pendingDeletes.current.add(itemId);
    const opacity = new Animated.Value(1);
    setDeletingRows((prev) => new Map(prev).set(itemId, opacity));

    try {
      const result = await UserStore.deleteNotificationItem(itemId);
      if (!result.ok) { showToast(result.message, 'error'); return; }

      const reduceMotion = Platform.OS === 'web'
        ? globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
        : await AccessibilityInfo.isReduceMotionEnabled().catch(() => false);
      if (!reduceMotion) {
        await new Promise((resolve) => {
          Animated.timing(opacity, {
            toValue: 0,
            duration: 180,
            useNativeDriver: Platform.OS !== 'web',
          }).start(resolve);
        });
      }

      deleteVersion.current += 1;
      setNotificationData((prev) => {
        const item = prev.items.find((notification) => notification.id === itemId);
        if (!item) return prev;
        const unread = item.status === 'Unread';
        return {
          ...prev,
          items: prev.items.filter((notification) => notification.id !== itemId),
          unreadCount: Math.max(0, prev.unreadCount - Number(unread)),
          readCount: Math.max(0, prev.readCount - Number(!unread)),
        };
      });
      refreshBadge();
    } catch {
      showToast('Unable to delete notification.', 'error');
    } finally {
      pendingDeletes.current.delete(itemId);
      setDeletingRows((prev) => {
        const next = new Map(prev);
        next.delete(itemId);
        return next;
      });
    }
  };

  const handleRead = async (itemId) => {
    const result = await UserStore.updateNotificationItem(itemId);
    if (!result.ok) {
      showToast(result.message, 'error');
      return;
    }
    await loadNotifications();
    refreshBadge();
  };

  // NEW: tapping any notification — marks it read (if unread) and, for a
  // lead-form submission notification, opens the response detail screen so
  // the ad owner can see exactly which ad the lead came from and what was
  // answered.
  const handleItemPress = async (item) => {
    if (String(item.status || '').toLowerCase() === 'unread') {
      await handleRead(item.id);
    }

    // Open the right screen based on type + data (news / profile / wallet / ...)
    navigateFromNotification(navigation, item);
  };

  const sortedItems = notificationData.items.filter((item) => {
    if (!dateFilter) return true;
    if (!item.date) return false;
    const raw = String(item.date);
    const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T12:00:00` : raw);
    return Number.isFinite(date.getTime()) && localDateKey(date) === dateFilter;
  }).sort(
    (a, b) => getNotificationSortValue(b) - getNotificationSortValue(a)
  );
  const currentUser = notificationData.currentUser;

  if (redirectingToSidebar) return null; // standalone (bina sidebar) khula to QuickMenu me redirect ho raha hai

  return (
    <SafeAreaView style={[styles.safeArea, nativeDark && { backgroundColor: theme.pageBg }]}>
      <View style={[styles.root, nativeDark && { backgroundColor: theme.pageBg }]}>
        {/* Header */}
        {Platform.OS === 'web' ? (
<ModuleWebHeader title="Notifications" navigation={navigation} onBack={() => smartGoBack(navigation, 'Home')} />
) : Platform.OS === 'android' ? (
<ModuleAndroidHeader title="Notifications" onBack={() => smartGoBack(navigation, 'QuickMenu')} />
) : (
<>
<View style={styles.customHeader}>
          <View
            style={[
              styles.headerInner,
              Platform.OS === 'web' && {
                paddingHorizontal: isMobileWeb ? 12 : 20,
                maxWidth: '100%',
              },
            ]}
          >
            <TouchableOpacity
              style={styles.backButton}
              onPress={() => smartGoBack(navigation, 'Home')}
              activeOpacity={0.75}
            >
              <Feather name="arrow-left" size={20} color={C.accent} />
            </TouchableOpacity>
            <Text style={styles.headerTitle}>Notifications</Text>
            <View style={styles.headerGhost} />
          </View>
        </View>
</>
)}

        <ScrollView
          style={[styles.scrollView, nativeDark && { backgroundColor: theme.pageBg }]}
          contentContainerStyle={[
            styles.scrollContent,
            nativeDark && { backgroundColor: theme.pageBg },
            Platform.OS === 'web' && { paddingHorizontal: 0, alignItems: 'stretch' },
            Platform.OS !== 'web' && { paddingBottom: 96 + insets.bottom },
          ]}
          showsVerticalScrollIndicator={false}
        >
          <WebContentWrapper isMobile={isMobileWeb}>
            {/* Hero card */}
            <View style={[styles.heroCard, isCompact && styles.heroCardCompact, darkSurface]}>
              <View style={styles.heroMainRow}>
                <View style={styles.heroIconWrap}>
                  <Feather name="bell" size={22} color={C.accent} />
                </View>
                <View style={styles.heroTextWrap}>
                  <Text style={styles.heroEyebrow}>INBOX CENTER</Text>
                  <Text style={[styles.heroTitle, isCompact && styles.heroTitleCompact, darkText]}>Stay updated with every activity</Text>
                  <Text style={[styles.heroSubtitle, darkSecondary]}>Account alerts, plan updates</Text>
                </View>
              </View>
              {!isMobileWeb && (currentUser?.name || currentUser?.email) ? (
                <View style={[styles.heroOwner, isCompact && styles.heroOwnerCompact]}>
                  <Text style={[styles.ownerName, darkText]} numberOfLines={1}>{currentUser?.name || 'RTI User'}</Text>
                  <Text style={[styles.ownerEmail, darkSecondary]} numberOfLines={1}>{currentUser?.email || ''}</Text>
                </View>
              ) : null}
            </View>

            {/* Stats row */}
            <View style={[styles.statsRow, isCompact && styles.statsRowCompact]}>
              <View style={[styles.statCard, styles.statCardMessages, isCompact && styles.statCardCompact, darkSurface]}>
                <View style={[styles.statIconWrap, styles.statIconMessages]}>
                  <Feather name="inbox" size={20} color={C.blue} />
                </View>
                <View style={[styles.statTextWrap, isCompact && styles.statTextCompact]}>
                  <Text style={[styles.statValue, darkText]}>{notificationData.items.length}</Text>
                  <Text style={[styles.statLabel, darkSecondary]}>Total</Text>
                </View>
              </View>
              <View style={[styles.statCard, styles.statCardUnread, isCompact && styles.statCardCompact, darkSurface]}>
                <View style={[styles.statIconWrap, styles.statIconUnread]}>
                  <Feather name="bell" size={20} color={C.red} />
                </View>
                <View style={[styles.statTextWrap, isCompact && styles.statTextCompact]}>
                  <Text style={[styles.statValue, darkText]}>{notificationData.unreadCount}</Text>
                  <Text style={[styles.statLabel, darkSecondary]}>Unread</Text>
                </View>
              </View>
              <View style={[styles.statCard, styles.statCardRead, isCompact && styles.statCardCompact, darkSurface]}>
                <View style={[styles.statIconWrap, styles.statIconRead]}>
                  <Feather name="check-circle" size={20} color={C.green} />
                </View>
                <View style={[styles.statTextWrap, isCompact && styles.statTextCompact]}>
                  <Text style={[styles.statValue, darkText]}>{notificationData.readCount}</Text>
                  <Text style={[styles.statLabel, darkSecondary]}>Read</Text>
                </View>
              </View>
            </View>

            {/* Notifications list card */}
            <View style={[styles.listCard, isCompact && styles.listCardCompact, darkSurface]}>
              <View style={styles.listHeaderRow}>
                <View style={styles.listTitleWrap}>
                  <Text style={[styles.listTitle, darkText]}>Recent Notifications</Text>
                  <View style={styles.listTitleUnderline} />
                  <Text style={[styles.listSubtitle, darkSecondary]}>
                    Unread notifications are shown at the top. Tap a notification to mark it as read.
                  </Text>
                </View>
                <View style={styles.listHeaderActions}>
                  <View style={[styles.filterPill, nativeDark && { backgroundColor: theme.inputBg, borderColor: theme.cardBorder }]}>
                    <Feather name="clock" size={13} color={C.accent} />
                    <Text style={[styles.filterPillText, darkText]}>Latest First</Text>
                  </View>
                  {Platform.OS === 'web' ? React.createElement('input', {
                    type: 'date', value: dateFilter, 'aria-label': 'Filter notifications by date',
                    onChange: (event) => setDateFilter(event.target.value),
                    style: { minHeight: 38, padding: '8px 10px', borderRadius: 20, color: '#1e293b', backgroundColor: '#f8fafc' },
                  }) : (
                    <TouchableOpacity style={[styles.filterPill, nativeDark && { backgroundColor: theme.inputBg, borderColor: theme.cardBorder }]} onPress={() => setShowDatePicker(true)} accessibilityRole="button" accessibilityLabel="Filter notifications by date">
                      <Feather name="calendar" size={13} color={C.accent} />
                      <Text style={[styles.filterPillText, darkText]}>{dateFilter || 'Choose date'}</Text>
                    </TouchableOpacity>
                  )}
                  {dateFilter ? (
                    <TouchableOpacity style={[styles.filterPill, nativeDark && { backgroundColor: theme.inputBg, borderColor: theme.cardBorder }]} onPress={() => setDateFilter('')} accessibilityRole="button" accessibilityLabel="Clear date filter">
                      <Feather name="x" size={13} color={C.accent} />
                      <Text style={[styles.filterPillText, darkText]}>Clear date</Text>
                    </TouchableOpacity>
                  ) : null}
                  {notificationData.unreadCount > 0 ? (
                    <TouchableOpacity
                      style={[styles.markReadPill, nativeDark && { backgroundColor: theme.inputBg, borderColor: theme.cardBorder }]}
                      onPress={handleMarkAllRead}
                      activeOpacity={0.8}
                    >
                      <Feather name="check-circle" size={13} color={C.accent} />
                      <Text style={[styles.markReadPillText, darkText]}>Mark all as read</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              </View>

              {showDatePicker && Platform.OS !== 'web' ? (
                <DateTimePicker value={dateFilter ? new Date(`${dateFilter}T12:00:00`) : new Date()} mode="date" onChange={(event, date) => { setShowDatePicker(false); if (date && event.type !== 'dismissed') setDateFilter(localDateKey(date)); }} />
              ) : null}
              {dateFilter && notificationData.hasMore ? <Text style={[styles.listSubtitle, darkSecondary]}>Filtering loaded notifications. Use Load more to check older notifications.</Text> : null}

              {loading && !sortedItems.length ? (
                <View style={[styles.stateCard, darkSurface]}>
                  <Feather name="loader" size={18} color="#94a3b8" />
                  <Text style={[styles.loadingText, darkSecondary]}>Loading notifications...</Text>
                </View>
              ) : sortedItems.length || notificationData.hasMore ? (
                <View style={styles.notificationList}>
                  {dateFilter && !sortedItems.length ? <Text style={[styles.emptyText, darkSecondary]}>No loaded notifications for this date.</Text> : null}
                  {sortedItems.map((item, index) => {
                    const accent = getNotificationAccent(item);
                    const unread = String(item.status || '').toLowerCase() === 'unread';
                    const isLeadForm = item.type === 'lead_form_submission';
                    const isLast = index === sortedItems.length - 1;
                    const deleteOpacity = deletingRows.get(item.id);

                    return (
                      <Animated.View key={item.id} style={{ opacity: deleteOpacity ?? 1 }}>
                        <TouchableOpacity
                          style={[
                            styles.notificationRow,
                            nativeDark && { backgroundColor: 'transparent', borderColor: theme.cardBorder },
                            unread && (nativeDark ? { backgroundColor: theme.inputBg } : styles.notificationRowUnread),
                            isLast && { borderBottomWidth: 0 },
                            Platform.OS === 'android' && { paddingHorizontal: 12, marginBottom: 8, borderWidth: 1, borderColor: nativeDark ? theme.cardBorder : '#e2e8f0', borderRadius: 12, elevation: 0 },
                          ]}
                          activeOpacity={0.86}
                          disabled={Boolean(deleteOpacity)}
                          onPress={() => handleItemPress(item)}
                        >
                          <View
                            style={[
                              styles.notificationIconWrap,
                              { backgroundColor: accent.bg, borderWidth: 1, borderColor: accent.border },
                            ]}
                          >
                            <Feather name={accent.icon} size={18} color={accent.tint} />
                          </View>

                          <View style={styles.notificationContent}>
                            <View style={styles.notificationTitleRow}>
                              <Text style={[styles.notificationTitle, darkText]}>{item.title}</Text>
                              {unread ? (
                                <View style={styles.newBadge}>
                                  <Text style={styles.newBadgeText}>NEW</Text>
                                </View>
                              ) : null}
                            </View>
                            <Text style={[styles.notificationMessage, darkSecondary]}>{item.message}</Text>

                            {isLeadForm ? (
                              <View style={styles.rowAction}>
                                <Feather name="clipboard" size={13} color={C.accent} />
                                <Text style={styles.rowActionText}>View Response</Text>
                              </View>
                            ) : null}
                          </View>

                          <View style={[styles.notificationRight, Platform.OS === 'android' && { gap: 12 }]}>
                            <View style={styles.notificationTimeRow}>
                              <Text style={[styles.notificationTime, darkSecondary]}>
                                {formatNotificationDate(item.date)}
                              </Text>
                              {unread ? <View style={styles.unreadDot} /> : null}
                            </View>
                            <TouchableOpacity
                              accessibilityRole="button"
                              accessibilityLabel="Delete notification"
                              disabled={Boolean(deleteOpacity)}
                              onPress={(event) => {
                                event.stopPropagation();
                                handleDelete(item.id);
                              }}
                              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                              activeOpacity={0.7}
                            >
                              <Feather name="trash-2" size={15} color="#94a3b8" />
                            </TouchableOpacity>
                          </View>
                        </TouchableOpacity>
                      </Animated.View>
                    );
                  })}
                  {notificationData.hasMore ? (
                    <TouchableOpacity
                      style={[styles.markReadPill, { alignSelf: 'center', marginTop: 14 }, nativeDark && { backgroundColor: theme.inputBg, borderColor: theme.cardBorder }]}
                      onPress={handleLoadMore}
                      disabled={loadingMore}
                      activeOpacity={0.8}
                    >
                      <Feather name="chevrons-down" size={14} color={C.accent} />
                      <Text style={[styles.markReadPillText, darkText]}>{loadingMore ? 'Loading...' : 'Load more'}</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              ) : (
                <View style={styles.emptyState}>
                  <View style={styles.emptyIconWrap}>
                    <Feather name="inbox" size={24} color={C.accent} />
                  </View>
                  <Text style={[styles.emptyTitle, darkText]}>{dateFilter ? 'No notifications for this date' : 'No notifications yet'}</Text>
                  <Text style={[styles.emptyText, darkSecondary]}>
                    {dateFilter ? 'Choose another date or clear the filter.' : 'New updates will appear here when they arrive.'}
                  </Text>
                </View>
              )}
            </View>
          </WebContentWrapper>
        </ScrollView>
      </View>
    </SafeAreaView>
  );
}
