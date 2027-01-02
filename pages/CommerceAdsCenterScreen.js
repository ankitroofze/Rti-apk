import React, { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  ImageBackground,
  Modal,
  Platform,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Switch,

  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { Text } from '../components/LocalizedText';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFonts, Roboto_400Regular, Roboto_700Bold } from '@expo-google-fonts/roboto';
import { UserStore } from '../store/UserStore';
import { AuthAPI } from '../auth/ClientAPI/AuthApi';
import ModuleWebHeader from '../components/Modulewebheader';
import { useQuickMenuRedirect } from '../utils/useQuickMenuRedirect';
import { useTheme } from '../contexts/ThemeContext';

const notify = (title, message) => {
  Alert.alert(title, message);
};

const StatCard = ({ icon, label, value, color, onPress, cardWidth, nativeDark, theme }) => (
  <TouchableOpacity
    style={[styles.statCard, { width: cardWidth }, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]}
    onPress={onPress}
    activeOpacity={0.85}
  >
    <View style={[styles.statIcon, { backgroundColor: '#fee2e2' }, nativeDark && { backgroundColor: theme.inputBg }]}>
      <Ionicons name={icon} size={26} color={color} />
    </View>
    <View style={{ flex: 1 }}>
      <Text style={[styles.statLabel, nativeDark && { color: theme.textSecondary }]}>{label}</Text>
      <Text style={[styles.statValue, nativeDark && { color: theme.text }]}>{value}</Text>
    </View>
    <View style={styles.statAccent} />
  </TouchableOpacity>
);

const ActionButton = ({ icon, label, onPress, color, cardWidth }) => (
  <TouchableOpacity
    style={[styles.actionButton, { width: cardWidth }]}
    onPress={onPress}
    activeOpacity={0.85}
  >
    <View style={[styles.actionIcon, { backgroundColor: `${color}15` }]}>
      <Ionicons name={icon} size={24} color={color} />
    </View>
    <Text style={styles.actionLabel}>{label}</Text>
  </TouchableOpacity>
);

const confirmDelete = (title, message, onYes) => {
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: onYes },
  ]);
};

const priceLabel = (value) => {
  const raw = String(value || '').replace(/[^\d.]/g, '');
  return raw ? `\u20B9${Number(raw).toLocaleString('en-IN')}` : 'Price N/A';
};

const ProductCard = ({ item, cardWidth, onOpen, onEdit, onDelete, onToggleStock, stockBusy, nativeDark, theme }) => {
  const image = item.image || item.mediaItems?.[0]?.uri || '';
  const inStock = item.in_stock !== false;
  const meta = [item.sector, item.city].filter(Boolean).join('  \u2022  ');
  return (
    <TouchableOpacity style={[styles.pCard, { width: cardWidth }, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]} activeOpacity={0.9} onPress={onOpen}>
      <View>
        {image ? (
          <Image source={{ uri: image }} style={styles.pImage} resizeMode="cover" />
        ) : (
          <View style={[styles.pImage, styles.pImageEmpty]}>
            <Ionicons name="image-outline" size={30} color={nativeDark ? '#ffffff' : '#cbd5e1'} />
          </View>
        )}
        <View style={styles.pMineBadge}>
          <Ionicons name="checkmark-circle" size={12} color="#fff" />
          <Text style={styles.pMineBadgeText}>My Product</Text>
        </View>
        {!inStock ? (
          <View style={styles.pOutBadge}><Text style={styles.pOutBadgeText}>Out of Stock</Text></View>
        ) : null}
      </View>
      <View style={styles.pBody}>
        <Text translate={!item.title} style={[styles.pTitle, nativeDark && { color: theme.text }]} numberOfLines={2}>{item.title || 'Untitled Product'}</Text>
        {!!meta && <Text style={[styles.pMeta, nativeDark && { color: theme.textSecondary }]} numberOfLines={1}>{meta}</Text>}
        <Text style={[styles.pPrice, nativeDark && { color: '#fb7185' }]}>{priceLabel(item.price)}</Text>

        <View style={styles.pStockRow}>
          <Text style={[styles.pStockText, { color: nativeDark ? (inStock ? '#86efac' : '#fca5a5') : (inStock ? '#166534' : '#b91c1c') }]}>
            {inStock ? '\u25CF In Stock' : '\u25CF Out of Stock'}
          </Text>
          {/* Card ka onPress (popup) na chale, isliye alag touchable me */}
          <TouchableOpacity activeOpacity={1} onPress={() => {}}>
            <Switch
              value={inStock}
              onValueChange={onToggleStock}
              disabled={Boolean(stockBusy)}
              trackColor={{ false: '#fca5a5', true: '#86efac' }}
              thumbColor={inStock ? '#16a34a' : '#dc2626'}
              style={{ transform: [{ scaleX: 0.8 }, { scaleY: 0.8 }] }}
            />
          </TouchableOpacity>
        </View>

        <View style={styles.pActions}>
          <TouchableOpacity style={[styles.editBtn, { flex: 1, justifyContent: 'center' }]} onPress={onEdit} activeOpacity={0.85}>
            <Ionicons name="create-outline" size={15} color="#fff" />
            <Text style={styles.editBtnText}>Edit</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.deleteBtn, { flex: 1, justifyContent: 'center' }]} onPress={onDelete} activeOpacity={0.85}>
            <Ionicons name="trash-outline" size={15} color="#dc2626" />
              <Text style={[styles.deleteBtnText, nativeDark && { color: '#fca5a5' }]}>Delete</Text>
          </TouchableOpacity>
        </View>
      </View>
    </TouchableOpacity>
  );
};

export default function CommerceAdsCenterScreen({ navigation, route }) {
  const { isDark, theme } = useTheme();
  const nativeDark = Platform.OS !== 'web' && isDark;
  // Desktop web par ye page sidebar wale shell ke andar hi khule
  const redirectingToSidebar = useQuickMenuRedirect(navigation, 'CommerceAdsCenter');
  const [fontsLoaded] = useFonts({ Roboto_400Regular, Roboto_700Bold });
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const [user, setUser] = useState(null);
  const [stats, setStats] = useState({ myListings: 0 });
  const [loading, setLoading] = useState(true);
  const [products, setProducts] = useState([]);

  // ── Responsive sizing ───────────────────────────────────────────────────
  // Use most of the available width, only cap it on very large screens (web/tablet)
  const CONTENT_MAX_WIDTH = 1100;
  const contentWidth = Math.min(windowWidth, CONTENT_MAX_WIDTH);
  const horizontalPadding = windowWidth > 700 ? 32 : 16;
  const gap = 16;

  // Decide columns based on available width so cards never look tiny in the middle
  const usableWidth = contentWidth - horizontalPadding * 2;
  const statColumns = usableWidth > 600 ? 3 : usableWidth > 460 ? 2 : 1;
  const actionColumns = usableWidth > 760 ? 3 : usableWidth > 460 ? 2 : 1;

  const statCardWidth = (usableWidth - gap * (statColumns - 1)) / statColumns;
  // Product cards: mobile par 2 ek line me, bade screen par 3 / 4
  const productColumns = usableWidth > 900 ? 4 : usableWidth > 640 ? 3 : 2;
  const productCardWidth = Math.floor((usableWidth - gap * (productColumns - 1)) / productColumns);
  const actionCardWidth = (usableWidth - gap * (actionColumns - 1)) / actionColumns;

  // 🐞 FIX: pehle har focus par poori list hatakar spinner dikhta tha — update ke baad data "gayab" lagta tha.
  // Ab spinner sirf pehli baar; baad me purani list dikhti rehti hai aur fresh data aate hi replace ho jaati hai.
  const hasLoadedRef = useRef(false);
  const loadData = useCallback(async () => {
    if (!hasLoadedRef.current) setLoading(true);
    try {
      const currentUser = await UserStore.getCurrentUser();
      setUser(currentUser || null);

      const currentEmail = String(currentUser?.email || '').trim().toLowerCase();
      const currentId = String(currentUser?.id ?? currentUser?.user_id ?? '').trim().toLowerCase();
      // listing ka owner kabhi email, kabhi numeric user_id (createdBy) hota hai — dono match karo
      const isMine = (item) =>
        item.is_mine === true ||
        [item.owner_email, item.createdBy, item.user_id]
          .map((v) => String(v ?? '').trim().toLowerCase())
          .filter(Boolean)
          .some((o) => (currentEmail && o === currentEmail) || (currentId && o === currentId));

      // 1) My Listings — jitne products maine add kiye (My Listings screen jaisa hi logic)
      const summary = await UserStore.getEcomeMarketplaceSummary({ forceRefresh: true });
      const listings = Array.isArray(summary?.listings) ? summary.listings : [];
      const mine = listings.filter(isMine);
      // 🐞 FIX: server list fail (timeout/network) ho aur kuch na mile to purani dikh rahi list mat hatao
      const keepPrevious = Boolean(summary?.listingsError) && mine.length === 0;
      if (!keepPrevious) {
        setProducts(mine);
        setStats({ myListings: mine.length });
      }
    } catch (error) {
      console.error('Commerce hub load error:', error);
      notify('Load failed', 'Unable to load commerce dashboard.');
    } finally {
      hasLoadedRef.current = true;
      setLoading(false);
    }
  }, []);

  // route.params.refresh: Sell (edit) se update ke baad aata hai — dobara fresh load chalta hai
  useFocusEffect(
    useCallback(() => {
      loadData();
    }, [loadData, route?.params?.refresh])
  );

  // ✅ In Stock / Out of Stock toggle — turant UI badlo, fail ho to wapas purani value
  const [stockBusyId, setStockBusyId] = useState(null);
  const [selectedProductId, setSelectedProductId] = useState(null); // row click => modal
  const selectedProduct = products.find((p) => String(p.id) === String(selectedProductId)) || null;
  const handleToggleStock = async (item, next) => {
    if (stockBusyId) return;
    setStockBusyId(item.id);
    setProducts((prev) => prev.map((p) => (String(p.id) === String(item.id) ? { ...p, in_stock: next } : p)));
    const result = await UserStore.updateEcomeListingStock(item.id, next);
    if (!result?.ok) {
      setProducts((prev) => prev.map((p) => (String(p.id) === String(item.id) ? { ...p, in_stock: !next } : p)));
      notify('Update failed', result?.message || 'Unable to update stock.');
    }
    setStockBusyId(null);
  };

  const handleEditProduct = (item) => navigation.navigate('Sell', { editListing: item });

  const handleDeleteProduct = (item) => {
    confirmDelete('Delete Product', 'Are you sure you want to delete this product? This cannot be undone.', async () => {
      const result = await UserStore.deleteEcomeListing(item.id);
      if (result?.ok) {
        setProducts((prev) => prev.filter((p) => String(p.id) !== String(item.id)));
        setStats((prev) => ({ ...prev, myListings: Math.max(0, prev.myListings - 1) }));
      } else {
        notify('Delete failed', result?.message || 'Unable to delete this product.');
      }
    });
  };

  if (redirectingToSidebar) return null;

  if (loading) {
    return (
      <View style={[styles.root, nativeDark && { backgroundColor: theme.pageBg }, { justifyContent: 'center', alignItems: 'center' }]}>
        <ActivityIndicator size="large" color="#b91c1c" />
      </View>
    );
  }

  return (
    <SafeAreaView style={[styles.root, nativeDark && { backgroundColor: theme.pageBg }] }>
         <StatusBar barStyle="light-content" backgroundColor="transparent" translucent />

      {/* Web header — same shared red header as Settings/Wallet */}
      <ModuleWebHeader title="My Ecom Product" navigation={navigation} />

      {/* Native header — same red image design as Settings screen */}
      {Platform.OS !== 'web' && (
        <ImageBackground
          source={require('../assets/images/profile-red.png')}
          resizeMode="cover"
          style={[styles.header, { paddingHorizontal: horizontalPadding, paddingTop: insets.top + 8 }]}
        >
          <TouchableOpacity
            style={styles.backBtn}
            onPress={() => navigation.goBack()}
            activeOpacity={0.85}
          >
            <Ionicons name="chevron-back" size={22} color="#ffffff" />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={styles.headerTitle}>My Ecom Product</Text>
            <Text style={styles.headerSub}>Manage listings and enquiries</Text>
          </View>
        </ImageBackground>
      )}
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
      >
        <View
          style={[
            styles.container,
            { width: contentWidth, paddingHorizontal: horizontalPadding, paddingBottom: insets.bottom + 32 },
          ]}
        >
          <View style={[styles.welcomeCard, nativeDark && { backgroundColor: '#991b1b' }]}>
            <View style={[styles.welcomeIcon, nativeDark && { backgroundColor: theme.inputBg, borderColor: theme.cardBorder, borderWidth: 1 }]}>
              <Ionicons name="storefront" size={32} color="#b91c1c" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.welcomeTitle}>Welcome, {user?.name ? <Text translate={false}>{user.name}</Text> : 'Seller'}</Text>
              <Text style={styles.welcomeSub}>Your subscription marketplace dashboard</Text>
            </View>
          </View>

          <View style={[styles.statsGrid, { gap }]}>
            <StatCard
              icon="layers"
              label="My Product"
              value={stats.myListings}
              color="#b91c1c"
              cardWidth={statCardWidth}
              nativeDark={nativeDark}
              theme={theme}
              onPress={() => navigation.navigate('MyListings')}
            />
          </View>

          {/* ---- My Products (jitne add karoge sab yahin aate jayenge) ---- */}
          <View style={styles.section}>
            <View style={styles.sectionHeadRow}>
              <Text style={[styles.sectionTitle, nativeDark && { color: theme.text }]}>My Products ({products.length})</Text>
              <TouchableOpacity style={styles.addBtn} onPress={() => navigation.navigate('Sell')} activeOpacity={0.85}>
                <Ionicons name="add" size={16} color="#fff" />
                <Text style={styles.addBtnText}>Add Product</Text>
              </TouchableOpacity>
            </View>
            {products.length > 0 ? (
              <View style={[styles.productGrid, { gap }]}>
                {products.map((item) => (
                  <ProductCard
                    key={`prod-${item.id}`}
                    item={item}
                    cardWidth={productCardWidth}
                    onOpen={() => setSelectedProductId(item.id)}
                    onEdit={() => handleEditProduct(item)}
                    onDelete={() => handleDeleteProduct(item)}
                    onToggleStock={(v) => handleToggleStock(item, v)}
                    stockBusy={String(stockBusyId) === String(item.id)}
                    nativeDark={nativeDark}
                    theme={theme}
                  />
                ))}
              </View>
            ) : (
              <View style={[styles.emptyBox, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]}>
                <Ionicons name="cube-outline" size={34} color="#fca5a5" />
                <Text style={[styles.emptyTitle, nativeDark && { color: theme.text }]}>No products yet</Text>
                <Text style={[styles.emptyText2, nativeDark && { color: theme.textSecondary }]}>Products you add on the Sell page will appear here.</Text>
              </View>
            )}
          </View>
        </View>
      </ScrollView>

      {/* ---- Product modal: yahin se In Stock / Out of Stock toggle ---- */}
      {selectedProduct ? (
        <Modal visible transparent animationType="fade" onRequestClose={() => setSelectedProductId(null)}>
          <View style={styles.pmBackdrop}>
            <TouchableOpacity style={StyleSheet.absoluteFill} activeOpacity={1} onPress={() => setSelectedProductId(null)} />
            <View style={[styles.pmCard, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder, borderWidth: 1 }]}>
              <View style={styles.pmHeader}>
                <Text translate={!selectedProduct.title} style={[styles.pmTitle, nativeDark && { color: theme.text }]} numberOfLines={2}>{selectedProduct.title || 'Untitled Product'}</Text>
                <TouchableOpacity onPress={() => setSelectedProductId(null)} style={styles.pmClose} activeOpacity={0.8}>
                  <Ionicons name="close" size={18} color={nativeDark ? theme.textSecondary : '#64748b'} />
                </TouchableOpacity>
              </View>
              {(selectedProduct.image || selectedProduct.mediaItems?.[0]?.uri) ? (
                <Image source={{ uri: selectedProduct.image || selectedProduct.mediaItems?.[0]?.uri }} style={styles.pmImage} resizeMode="cover" />
              ) : null}
              <Text style={[styles.pmMeta, nativeDark && { color: theme.textSecondary }]}>{[selectedProduct.sector, selectedProduct.city].filter(Boolean).join('  \u2022  ')}</Text>
              <Text style={[styles.pmPrice, nativeDark && { color: '#fb7185' }]}>{priceLabel(selectedProduct.price)}</Text>

              <View style={[styles.pmStockBox, selectedProduct.in_stock === false ? styles.pmStockOut : styles.pmStockIn, nativeDark && { backgroundColor: theme.inputBg, borderColor: theme.cardBorder }]}>
                <View style={{ flex: 1, paddingRight: 10 }}>
                  <Text style={{ fontSize: 15, fontWeight: '800', color: nativeDark ? (selectedProduct.in_stock === false ? '#fca5a5' : '#86efac') : (selectedProduct.in_stock === false ? '#b91c1c' : '#166534') }}>
                    {selectedProduct.in_stock === false ? 'Out of Stock' : 'In Stock'}
                  </Text>
                  <Text style={{ fontSize: 11.5, color: nativeDark ? theme.textSecondary : '#64748b', marginTop: 2 }}>
                    {selectedProduct.in_stock === false
                      ? 'Buyers ko "Out of Stock" dikh raha hai. Stock aane par ON karo.'
                      : 'Stock khatam ho jaye to toggle OFF karo.'}
                  </Text>
                </View>
                <Switch
                  value={selectedProduct.in_stock !== false}
                  onValueChange={(v) => handleToggleStock(selectedProduct, v)}
                  disabled={String(stockBusyId) === String(selectedProduct.id)}
                  trackColor={{ false: '#fca5a5', true: '#86efac' }}
                  thumbColor={selectedProduct.in_stock === false ? '#dc2626' : '#16a34a'}
                />
              </View>

              <View style={styles.pmActions}>
                <TouchableOpacity style={styles.editBtn} activeOpacity={0.85} onPress={() => { const p = selectedProduct; setSelectedProductId(null); handleEditProduct(p); }}>
                  <Ionicons name="create-outline" size={16} color="#fff" />
                  <Text style={styles.editBtnText}>Edit</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.deleteBtn} activeOpacity={0.85} onPress={() => { const p = selectedProduct; setSelectedProductId(null); handleDeleteProduct(p); }}>
                  <Ionicons name="trash-outline" size={16} color="#dc2626" />
                  <Text style={styles.deleteBtnText}>Delete</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#f8fafc',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    gap: 12,
  },
  backBtn: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: 19,
    fontWeight: '800',
    color: '#ffffff',
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : 'Roboto_700Bold',
  },
  headerSub: {
    fontSize: 13,
    color: '#ffffff',
    marginTop: 2,
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : 'Roboto_400Regular',
  },
  scrollContent: {
    alignItems: 'center',
  },
  container: {
    paddingTop: 20,
    alignSelf: 'center',
  },
  welcomeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#b91c1c',
    padding: 22,
    borderRadius: 20,
    marginBottom: 20,
    gap: 16,
    ...(Platform.OS === 'web'
      ? { boxShadow: '0 6px 18px rgba(185,28,28,0.28)' }
      : { elevation: 4, shadowColor: '#b91c1c', shadowOpacity: 0.28, shadowRadius: 10, shadowOffset: { width: 0, height: 4 } }),
  },
  welcomeIcon: {
    width: 56,
    height: 56,
    borderRadius: 18,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },
   welcomeTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#ffffff',
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : 'Roboto_700Bold',
  },
  welcomeSub: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.85)',
    marginTop: 2,
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : 'Roboto_400Regular',
  },
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginBottom: 22,
  },
  statCard: {
    backgroundColor: '#fff',
    borderRadius: 18,
    padding: 18,
    borderWidth: 1,
    borderColor: '#fecaca',
    minHeight: 130,
    overflow: 'hidden',
  },
  statAccent: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 5, backgroundColor: '#b91c1c' },
  statIcon: {
    width: 48,
    height: 48,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  statLabel: {
    fontSize: 13,
    color: '#64748b',
    marginBottom: 8,
  },
  statValue: {
    fontSize: 28,
    fontWeight: '800',
    color: '#b91c1c',
  },
  section: {
    marginBottom: 20,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0f172a',
  },
  sectionHeadRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14, gap: 10 },
  addBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#b91c1c', paddingHorizontal: 14, height: 36, borderRadius: 10 },
  addBtnText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  productGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  pCard: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#e2e8f0', overflow: 'hidden' },
  pImage: { width: '100%', height: 130, backgroundColor: '#f1f5f9' },
  pImageEmpty: { alignItems: 'center', justifyContent: 'center' },
  pMineBadge: { position: 'absolute', left: 8, top: 8, flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#b91c1c', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  pMineBadgeText: { color: '#fff', fontSize: 10.5, fontWeight: '800' },
  pOutBadge: { position: 'absolute', left: 8, bottom: 8, backgroundColor: '#dc2626', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3 },
  pOutBadgeText: { color: '#fff', fontSize: 10.5, fontWeight: '800' },
  pBody: { padding: 10 },
  pTitle: { fontSize: 14, fontWeight: '800', color: '#0f172a', minHeight: 36 },
  pMeta: { fontSize: 11.5, color: '#64748b', marginTop: 2 },
  pPrice: { fontSize: 16, fontWeight: '800', color: '#b91c1c', marginTop: 4 },
  pStockRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4, marginBottom: 6 },
  pStockText: { fontSize: 12, fontWeight: '800' },
  pActions: { flexDirection: 'row', gap: 8 },
  emptyBox: { alignItems: 'center', backgroundColor: '#fff', borderWidth: 1, borderColor: '#fecaca', borderStyle: 'dashed', borderRadius: 16, padding: 28, gap: 6 },
  emptyTitle: { fontSize: 15, fontWeight: '800', color: '#0f172a' },
  emptyText2: { fontSize: 13, color: '#64748b', textAlign: 'center' },
  actionsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  actionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: '#fff',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    padding: 16,
    minHeight: 76,
  },
  actionIcon: {
    width: 48,
    height: 48,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionLabel: {
    flex: 1,
    fontSize: 14,
    fontWeight: '700',
    color: '#0f172a',
  },
  emptyText: {
    fontSize: 13,
    color: '#64748b',
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 14,
    padding: 16,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 12,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 14,
    padding: 12,
    marginBottom: 10,
  },
  itemImage: { width: 64, height: 64, borderRadius: 10, backgroundColor: '#f1f5f9' },
  itemImageEmpty: { alignItems: 'center', justifyContent: 'center' },
  itemTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0f172a',
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : 'Roboto_700Bold',
  },
  itemMeta: { fontSize: 12, color: '#64748b', marginTop: 2 },
  pmBackdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.55)', alignItems: 'center', justifyContent: 'center', padding: 16 },
  pmCard: { width: '100%', maxWidth: 420, backgroundColor: '#fff', borderRadius: 16, padding: 16 },
  pmHeader: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8, marginBottom: 10 },
  pmTitle: { flex: 1, fontSize: 17, fontWeight: '800', color: '#0f172a' },
  pmClose: { width: 30, height: 30, borderRadius: 15, backgroundColor: '#f1f5f9', alignItems: 'center', justifyContent: 'center' },
  pmImage: { width: '100%', height: 170, borderRadius: 12, backgroundColor: '#f1f5f9', marginBottom: 10 },
  pmMeta: { fontSize: 12.5, color: '#64748b' },
  pmPrice: { fontSize: 16, fontWeight: '800', color: '#b91c1c', marginTop: 4, marginBottom: 12 },
  pmStockBox: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, marginBottom: 14 },
  pmStockIn: { backgroundColor: '#f0fdf4', borderColor: '#bbf7d0' },
  pmStockOut: { backgroundColor: '#fef2f2', borderColor: '#fecaca' },
  pmActions: { flexDirection: 'row', gap: 10, justifyContent: 'flex-end' },
  itemExtra: { fontSize: 12.5, fontWeight: '700', color: '#b91c1c', marginTop: 3 },
  itemActions: { flexDirection: 'row', gap: 8 },
  editBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: 14, height: 36, borderRadius: 10, backgroundColor: '#b91c1c',
  },
  editBtnText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  deleteBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: 12, height: 36, borderRadius: 10,
    backgroundColor: '#fef2f2', borderWidth: 1, borderColor: '#fecaca',
  },
  deleteBtnText: { color: '#dc2626', fontSize: 13, fontWeight: '700' },
});
