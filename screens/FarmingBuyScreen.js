import ModuleAndroidHeader from '../components/ModuleAndroidHeader';
import { smartGoBack } from '../utils/smartBack';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,


  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { Text, TextInput } from '../components/LocalizedText';
import KeyboardAwareScroll from '../components/KeyboardAwareScroll';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { UserStore } from '../store/UserStore';
import { useToast } from '../components/ui/ToastProvider';
import { isIdbMediaUri, resolveIdbMediaUriToObjectUrl } from '../utils/webMediaStore';
import ModuleWebHeader from '../components/Modulewebheader';
import { isMobileWebDevice } from '../utils/webDevice';
import Sidebar from '../components/Sidebar';
import PriceRangeSlider from '../components/PriceRangeSlider';
import { useTheme } from '../contexts/ThemeContext';

// Hero / banner — full banner image, drop your file at assets/images/ecom-buy-h.jpeg

const BRAND = {
  primary: '#dc2626',
  primaryDark: '#b91c1c',
  primaryLight: '#fef2f2',
  primaryBorder: '#fecaca',
  ink: '#0f172a',
  sub: '#64748b',
  faint: '#94a3b8',
  line: '#e2e8f0',
  blue: '#2563eb',
};

const CATEGORY_ICONS = {
  All: 'grid-outline',
  Electronics: 'hardware-chip-outline',
  Vehicles: 'car-sport-outline',
  'Mobiles & Tablets': 'phone-portrait-outline',
  Fashion: 'shirt-outline',
  'Home & Living': 'home-outline',
  'Books & Stationery': 'book-outline',
  Photography: 'camera-outline',
  Others: 'ellipsis-horizontal-outline',
};

const FALLBACK_CATEGORIES = [
  'Electronics',
  'Vehicles',
  'Mobiles & Tablets',
  'Fashion',
  'Home & Living',
  'Books & Stationery',
  'Others',
];

const SORT_OPTIONS = [
  { id: 'newest', label: 'Newest First' },
  { id: 'price_low', label: 'Price: Low to High' },
  { id: 'price_high', label: 'Price: High to Low' },
];

const priceValue = (v) => {
  const n = parseFloat(String(v || '').replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? n : 0;
};

// Slider ka max: listings ka sabse mehenga price upar round kiya hua (kam se kam 10,000)
const niceCeil = (n) => {
  if (!Number.isFinite(n) || n <= 10000) return 10000;
  const pow = Math.pow(10, Math.floor(Math.log10(n)));
  return Math.ceil(n / pow) * pow;
};
// Slider ka step: max ka ~1/100, 1 / 2 / 5 x 10^k me round
const niceStep = (max) => {
  const raw = Math.max(1, max / 100);
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / pow;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * pow;
};

const notify = (title, message) => {
  Alert.alert(title, message);
};

const money = (value) => {
  const text = String(value || '').trim();
  return text ? `₹ ${text}` : 'Price on request';
};

const normalizeIndianMobileNumber = (value = '') => {
  const digits = String(value || '').replace(/\D+/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits.slice(0, 10);
};

const isValidIndianMobileNumber = (value = '') =>
  /^[6-9]\d{9}$/.test(normalizeIndianMobileNumber(value));

const splitName = (name = '') => {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  return { firstName: parts[0] || '', lastName: parts.slice(1).join(' ') };
};

const getMediaItems = (item = {}) => {
  const items = Array.isArray(item.mediaItems) ? item.mediaItems : [];
  if (items.length) return items.filter((media) => media?.uri);
  const imageItems = Array.isArray(item.images)
    ? item.images.filter(Boolean).map((uri) => ({ uri: String(uri), type: 'image' }))
    : [];
  if (imageItems.length) return imageItems;
  if (item.mediaUri) return [{ uri: item.mediaUri, type: item.mediaType || 'image' }];
  return [];
};

const getRelativeTime = (dateStr) => {
  try {
    const diff = Date.now() - new Date(dateStr).getTime();
    const days = Math.floor(diff / 86400000);
    if (days <= 0) return 'Today';
    if (days === 1) return '1 day ago';
    return `${days} days ago`;
  } catch {
    return 'Recently';
  }
};

const getProductImages = (item = {}) =>
  getMediaItems(item).filter(
    (media) => media?.uri && String(media.type || '').toLowerCase() !== 'video'
  );

const ResolvedMediaImage = ({ uri, style, resizeMode }) => {
  const [resolvedUri, setResolvedUri] = useState(uri);

  useEffect(() => {
    let alive = true;
    let objectUrl = '';

    const resolve = async () => {
      if (Platform.OS !== 'web' || !isIdbMediaUri(uri)) {
        setResolvedUri(uri);
        return;
      }

      const nextUri = await resolveIdbMediaUriToObjectUrl(uri);
      if (!alive) {
        if (nextUri && typeof URL !== 'undefined') { try { URL.revokeObjectURL(nextUri); } catch {} }
        return;
      }
      objectUrl = nextUri || '';
      setResolvedUri(nextUri || uri);
    };

    resolve();
    return () => {
      alive = false;
      if (objectUrl && typeof URL !== 'undefined') {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [uri]);

  return <Image source={{ uri: resolvedUri }} style={style} resizeMode={resizeMode} />;
};

const ProductMedia = ({ item, onOpen }) => {
  const imageItems = getProductImages(item);
  const mediaItems = getMediaItems(item);
  const firstImage = imageItems[0];
  const firstMedia = mediaItems[0];
  const totalImages = imageItems.length;
  const isVideo = firstMedia?.uri && String(firstMedia.type || '').toLowerCase() === 'video';

  if (!firstMedia?.uri) {
    return (
      <View style={styles.cardMediaFallback}>
        <Ionicons name="image-outline" size={32} color="#94a3b8" />
        <Text style={styles.noImageText}>No Image</Text>
      </View>
    );
  }

  if (isVideo && !firstImage) {
    return (
      <TouchableOpacity
        activeOpacity={0.9}
        onPress={(e) => { e.stopPropagation?.(); onOpen?.(0); }}
        style={styles.cardMediaFallback}
      >
        <Ionicons name="videocam-outline" size={32} color="#16a34a" />
      </TouchableOpacity>
    );
  }

  return (
    <View>
      <ResolvedMediaImage
        uri={firstImage.uri}
        style={styles.cardImage}
        resizeMode="cover"
      />
      {totalImages > 1 && (
        <View style={styles.photoCountBadge}>
          <Ionicons name="images-outline" size={12} color="#fff" />
          <Text style={styles.photoCountText}>{totalImages} Photos</Text>
        </View>
      )}
    </View>
  );
};

const ProductGallery = ({ item, selectedIndex = 0, onSelectIndex, compact = false }) => {
  const mediaItems = getMediaItems(item);
  const activeIndex = Math.min(
    Math.max(Number(selectedIndex) || 0, 0),
    Math.max(mediaItems.length - 1, 0)
  );
  const activeMedia = mediaItems[activeIndex];

  if (!mediaItems.length) {
    return (
      <View style={styles.modalProductImageFallback}>
        <Ionicons name="image-outline" size={48} color="#16a34a" />
      </View>
    );
  }

  const isActiveImage = String(activeMedia?.type || '').toLowerCase() !== 'video';

  return (
    <View style={styles.gallery}>
      <View style={compact ? styles.galleryItemCompact : styles.galleryItem}>
        {isActiveImage ? (
          <ResolvedMediaImage uri={activeMedia.uri} style={styles.modalProductImage} resizeMode="cover" />
        ) : (
          <View style={styles.modalProductImageFallback}>
            <Ionicons name="videocam-outline" size={48} color="#16a34a" />
            <Text style={styles.videoLabel}>Video selected</Text>
          </View>
        )}
        {mediaItems.length > 1 && (
          <View style={styles.imageCounter}>
            <Text style={styles.imageCounterText}>{activeIndex + 1}/{mediaItems.length}</Text>
          </View>
        )}
        {/* ✅ Niche thumbnail list ki jagah left / right arrow buttons */}
        {mediaItems.length > 1 && (
          <>
            <TouchableOpacity
              style={[styles.galleryArrow, styles.galleryArrowLeft]}
              onPress={() => onSelectIndex?.((activeIndex - 1 + mediaItems.length) % mediaItems.length)}
              activeOpacity={0.8}
              accessibilityLabel="Previous image"
            >
              <Ionicons name="chevron-back" size={22} color="#0f172a" />
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.galleryArrow, styles.galleryArrowRight]}
              onPress={() => onSelectIndex?.((activeIndex + 1) % mediaItems.length)}
              activeOpacity={0.8}
              accessibilityLabel="Next image"
            >
              <Ionicons name="chevron-forward" size={22} color="#0f172a" />
            </TouchableOpacity>
          </>
        )}
      </View>
    </View>
  );
};

const InfoRow = ({ icon, label, value, nativeDark, theme }) => {
  const currentTheme = useTheme();
  nativeDark = Platform.OS !== 'web' && currentTheme.isDark;
  theme = currentTheme.theme;
  if (!value) return null;
  return (
    <View style={styles.infoRow}>
      <View style={styles.infoIconWrap}>
        <Ionicons name={icon} size={14} color="#16a34a" />
      </View>
      <Text style={[styles.infoLabel, nativeDark && { color: theme.textSecondary }]}>{label}: </Text>
      <Text style={[styles.infoValue, nativeDark && { color: theme.text }]}>{value}</Text>
    </View>
  );
};

const EnquiryFormModal = ({ product, onClose, onSaved }) => {
  const { isDark, theme } = useTheme();
  const nativeDark = Platform.OS !== 'web' && isDark;
  const { showToast } = useToast();
  const modalInsets = useSafeAreaInsets();
  const modalBottomPad = (modalInsets.bottom || (Platform.OS === 'android' ? 48 : 0)) + 8;
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [contact, setContact] = useState('');
  const [quantity, setQuantity] = useState(''); // ✅ buyer khud quantity likhega (enquiry me quantity rehti hai)
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      const user = await UserStore.getCurrentUser();
      if (!alive || !user) return;
      const nameParts = splitName(user.name);
      setFirstName(String(user.first_name || user.firstName || nameParts.firstName || '').trim());
      setLastName(String(user.last_name || user.lastName || nameParts.lastName || '').trim());
      setEmail(String(user.email || '').trim());
      setContact(normalizeIndianMobileNumber(user.mobile || user.mobile_number || user.contact_number || ''));
    };
    load();
    return () => { alive = false; };
  }, []);

  const handleSubmit = async () => {
    if (saving) return;
    const normalizedContact = normalizeIndianMobileNumber(contact);
    if (!firstName.trim()) { showToast('Please enter your first name.', 'error'); return; }
    if (!email.trim()) { showToast('Please enter your email.', 'error'); return; }
    if (!normalizedContact) { showToast('Please enter your contact number.', 'error'); return; }
    if (!isValidIndianMobileNumber(normalizedContact)) {
      showToast('Please enter a valid 10 digit contact number.', 'error');
      return;
    }
    setSaving(true);
    const qVal = quantity.trim();
    const result = await UserStore.createEcomeEnquiry(product.id, {
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      email: email.trim(),
      contact: normalizedContact,
      quantity: qVal,
      qty: qVal,
      order_qty: qVal,
      message: message.trim(),
    });
    setSaving(false);
    if (!result.ok) { showToast(result.message || 'Unable to submit enquiry.', 'error'); return; }
    const displayQty = result.qty || result.enquiry?.quantity || result.enquiry?.qty || qVal;
    showToast(`Your enquiry has been submitted${displayQty ? ` (Qty: ${displayQty})` : ''}.`, 'success');
    onSaved?.();
    onClose();
  };

  if (!product) return null;

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
      <Pressable style={styles.modalBackdrop} onPress={onClose}>
        <Pressable style={[styles.detailSheet, { maxHeight: '82%', paddingBottom: modalBottomPad }, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]} onPress={() => {}}>
          <View style={styles.sheetHeader}>
            <Text style={[styles.sheetTitle, nativeDark && { color: theme.text }]}>Send Enquiry</Text>
            <TouchableOpacity onPress={onClose} style={styles.modalCloseBtn} activeOpacity={0.8}>
              <Ionicons name="close" size={18} color="#64748b" />
            </TouchableOpacity>
          </View>
          <KeyboardAwareScroll
            contentContainerStyle={styles.formContent}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
          >
            <View style={[styles.productInfoBox, nativeDark && { backgroundColor: theme.inputBg, borderColor: theme.cardBorder }]}>
              <View style={{width:36,height:36,borderRadius:10,backgroundColor:nativeDark ? theme.card : '#fff',alignItems:'center',justifyContent:'center',borderWidth:1,borderColor:nativeDark ? theme.cardBorder : '#fecaca'}}>
                <Ionicons name="cube-outline" size={18} color="#dc2626" />
              </View>
              <View style={{flex:1}}>
                <Text style={[styles.productInfoLabel, nativeDark && { color: theme.textSecondary }]}>Product</Text>
                <Text style={[styles.productInfoValue, nativeDark && { color: theme.text }]}>{product.title}</Text>
              </View>
            </View>
            <Text style={[styles.formLabel, nativeDark && { color: theme.textSecondary }]}>First Name</Text>
            <View style={[styles.inputWrap, nativeDark && { backgroundColor: theme.inputBg, borderColor: theme.cardBorder }]}>
              <Ionicons name="person-outline" size={16} color="#94a3b8" />
              <TextInput onSubmitEditing={handleSubmit} style={[styles.input, nativeDark && { color: theme.text }]} value={firstName} onChangeText={setFirstName} placeholder="Enter first name" placeholderTextColor="#94a3b8" />
            </View>
            <Text style={[styles.formLabel, nativeDark && { color: theme.textSecondary }]}>Last Name</Text>
            <View style={[styles.inputWrap, nativeDark && { backgroundColor: theme.inputBg, borderColor: theme.cardBorder }]}>
              <Ionicons name="person-outline" size={16} color="#94a3b8" />
              <TextInput onSubmitEditing={handleSubmit} style={[styles.input, nativeDark && { color: theme.text }]} value={lastName} onChangeText={setLastName} placeholder="Enter last name" placeholderTextColor="#94a3b8" />
            </View>
            <Text style={[styles.formLabel, nativeDark && { color: theme.textSecondary }]}>Email</Text>
            <View style={[styles.inputWrap, nativeDark && { backgroundColor: theme.inputBg, borderColor: theme.cardBorder }]}>
              <Ionicons name="mail-outline" size={16} color="#94a3b8" />
              <TextInput onSubmitEditing={handleSubmit} style={[styles.input, nativeDark && { color: theme.text }]} value={email} onChangeText={setEmail} placeholder="Enter email" placeholderTextColor="#94a3b8" keyboardType="email-address" autoCapitalize="none" />
            </View>
            <Text style={[styles.formLabel, nativeDark && { color: theme.textSecondary }]}>Contact Number</Text>
            <View style={[styles.inputWrap, nativeDark && { backgroundColor: theme.inputBg, borderColor: theme.cardBorder }]}>
              <Ionicons name="call-outline" size={16} color="#94a3b8" />
              <TextInput onSubmitEditing={handleSubmit} style={[styles.input, nativeDark && { color: theme.text }]} value={contact} onChangeText={(v) => setContact(normalizeIndianMobileNumber(v))} placeholder="Enter contact number" placeholderTextColor="#94a3b8" keyboardType="phone-pad" maxLength={10} />
            </View>
            <Text style={[styles.formLabel, nativeDark && { color: theme.textSecondary }]}>Quantity</Text>
            <View style={[styles.inputWrap, nativeDark && { backgroundColor: theme.inputBg, borderColor: theme.cardBorder }]}>
              <Ionicons name="layers-outline" size={16} color="#94a3b8" />
              <TextInput onSubmitEditing={handleSubmit} style={[styles.input, nativeDark && { color: theme.text }]} value={quantity} onChangeText={setQuantity} placeholder="Enter quantity (e.g. 10 kg, 2 pcs)" placeholderTextColor="#94a3b8" />
            </View>
            <Text style={[styles.formLabel, nativeDark && { color: theme.textSecondary }]}>Message</Text>
            <TextInput style={[styles.input, styles.textArea, nativeDark && { backgroundColor: theme.inputBg, borderColor: theme.cardBorder, color: theme.text }]} value={message} onChangeText={setMessage} placeholder="e.g. What is the final price?" placeholderTextColor="#94a3b8" multiline />
            <TouchableOpacity style={[styles.submitEnquiryBtn, saving && { opacity: 0.65 }]} onPress={handleSubmit} activeOpacity={0.85} disabled={saving}>
              {saving ? <ActivityIndicator size="small" color="#fff" /> : (
                <>
                  <Ionicons name="send" size={16} color="#fff" />
                  <Text style={styles.submitEnquiryText}>Send Enquiry</Text>
                </>
              )}
            </TouchableOpacity>
          </KeyboardAwareScroll>
        </Pressable>
      </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
};

export default function FarmingBuyScreen({ navigation, route }) {
  const { isDark, theme } = useTheme();
  const nativeDark = Platform.OS !== 'web' && isDark;
  // Desktop web par ye page kabhi bina sidebar ke na khule
  // ✅ Buy page sidebar ke bina, alag (standalone) page ki tarah khulta hai
  const redirectingToSidebar = false;
  const insets = useSafeAreaInsets();
  // Android nav bar (back/home/recent) ke neeche buttons na jaayein — isliye extra bottom space
  const sheetBottomPad = (insets.bottom || (Platform.OS === 'android' ? 48 : 0)) + 12;
  const { width } = useWindowDimensions();
  const isWeb = Platform.OS === 'web';
    const isWideWeb = isWeb && width >= 900;
    const isWideModal = isWeb && width >= 760;
  const compactCards = !isWideWeb; // mobile/narrow: ek line me 2 chhote cards
  const [sidebarVisible, setSidebarVisible] = useState(false);

  const [loading, setLoading] = useState(true);
  const [listings, setListings] = useState([]);
  const [loadError, setLoadError] = useState('');
  const [selectedProduct, setSelectedProduct] = useState(null);
  const [wishlist, setWishlist] = useState({});
  const toggleWishlist = (item) => {
    setWishlist((prev) => ({ ...prev, [item.id]: !prev[item.id] }));
  };
  const [selectedImageIndex, setSelectedImageIndex] = useState(0);
  const [enquiryProduct, setEnquiryProduct] = useState(null);
  const [showSortDropdown, setShowSortDropdown] = useState(false);

  // ✅ Apna khud ka product pehchanne ke liye logged-in user ki email
  const [myEmail, setMyEmail] = useState('');
  const [myId, setMyId] = useState('');
  useFocusEffect(useCallback(() => {
    let alive = true;
    (async () => {
      try {
        const u = await UserStore.getCurrentUser();
        if (alive) {
          setMyEmail(String(u?.email || '').trim().toLowerCase());
          setMyId(String(u?.id ?? u?.user_id ?? '').trim().toLowerCase());
        }
      } catch { if (alive) { setMyEmail(''); setMyId(''); } }
    })();
    return () => { alive = false; };
  }, []));
  const isMyProduct = useCallback((item) => {
    if (item?.is_mine === true) return true;
    if (!item || (!myEmail && !myId)) return false;
    // listing ka owner kabhi email aur kabhi numeric user_id (createdBy) hota hai — dono check karo
    const owners = [item.owner_email, item.createdBy, item.user_id]
      .map((v) => String(v ?? '').trim().toLowerCase())
      .filter(Boolean);
    return owners.some((o) => (myEmail && o === myEmail) || (myId && o === myId));
  }, [myEmail, myId]);

  // ── Marketplace UI state (search / category / price / sort) ──
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState('All');
  const [minPrice, setMinPrice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [sortBy, setSortBy] = useState('newest');

  // 🐞 FIX: pehle 2 load ek saath chalte (focus + refresh param) to purana/slow response naye response ko overwrite kar deta tha,
  // aur error aane par loading ya list galat state me reh jaati thi. Ab sirf sabse naya request apna result set karta hai.
  const loadReqRef = useRef(0);
  const loadListings = useCallback(async (force = false) => {
    const reqId = loadReqRef.current + 1;
    loadReqRef.current = reqId;
    setLoading(true);
    try {
      const summary = await UserStore.getEcomeMarketplaceSummary({ skipBlockedUsers: false, forceRefresh: force });
      if (reqId !== loadReqRef.current) return; // naya request chal raha hai — ye purana result ignore
      // ✅ Buy page par Out of Stock product nahi dikhega (seller ke apne pages par dikhta rahega)
      const all = Array.isArray(summary?.listings) ? summary.listings : [];
      setListings(all.filter((l) => l.in_stock !== false));
      setLoadError(summary?.listingsError || '');
    } catch (e) {
      console.warn('[FarmingBuy] loadListings failed:', e?.message || e);
      setLoadError(e?.message || 'Product list load nahi ho payi.');
    } finally {
      if (reqId === loadReqRef.current) setLoading(false);
    }
  }, []);

  const lastLoadRef = useRef(0);
  const lastEcomVersionRef = useRef(-1);
  const lastRefreshParamRef = useRef(null);
  useFocusEffect(useCallback(() => {
    const refreshParam = route?.params?.refresh;
    const isParamRefresh = Boolean(refreshParam && refreshParam !== lastRefreshParamRef.current);
    if (isParamRefresh) {
      lastRefreshParamRef.current = refreshParam;
    }
    // 30 sec ke andar dobara focus ho to reload mat karo — par product add/edit/delete hua ho to HAMESHA reload
    const ecomVersion = UserStore.getEcomChangeVersion?.() ?? 0;
    const changed = ecomVersion !== lastEcomVersionRef.current;
    if (!changed && !isParamRefresh && Date.now() - lastLoadRef.current < 30000 && listings.length) return;
    lastEcomVersionRef.current = ecomVersion;
    lastLoadRef.current = Date.now();
    loadListings(changed || isParamRefresh);
  }, [loadListings, listings.length, route?.params?.refresh]));

  // ── Price range slider (line type) ──
  const sliderMax = useMemo(
    () => niceCeil(listings.reduce((m, l) => Math.max(m, priceValue(l.price)), 0)),
    [listings]
  );
  const sliderStep = useMemo(() => niceStep(sliderMax), [sliderMax]);
  const sliderLow = minPrice ? Math.min(priceValue(minPrice), sliderMax) : 0;
  const sliderHigh = maxPrice ? Math.min(priceValue(maxPrice), sliderMax) : sliderMax;
  const handlePriceChange = (lo, hi) => {
    // Extreme par ho to filter "off" (empty) rakho -> sab products dikhte hain
    setMinPrice(lo <= 0 ? '' : String(lo));
    setMaxPrice(hi >= sliderMax ? '' : String(hi));
  };

  const categories = useMemo(() => {
    const fromData = Array.from(
      new Set(listings.map((l) => (l.sector || '').trim()).filter(Boolean))
    );
    const merged = fromData.length ? fromData : FALLBACK_CATEGORIES;
    return ['All', ...merged];
  }, [listings]);

  const filteredListings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const min = minPrice ? priceValue(minPrice) : null;
    const max = maxPrice ? priceValue(maxPrice) : null;

    let result = listings.filter((item) => {
      if (activeCategory !== 'All' && (item.sector || 'Others') !== activeCategory) return false;
      if (q) {
        const hay = `${item.title || ''} ${item.description || ''} ${item.city || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      const p = priceValue(item.price);
      if (min !== null && p < min) return false;
      if (max !== null && p > max) return false;
      return true;
    });

    if (sortBy === 'price_low') result = [...result].sort((a, b) => priceValue(a.price) - priceValue(b.price));
    else if (sortBy === 'price_high') result = [...result].sort((a, b) => priceValue(b.price) - priceValue(a.price));
    else result = [...result].sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));

    return result;
  }, [listings, activeCategory, searchQuery, minPrice, maxPrice, sortBy]);

  // Home ke Ecom card se aaye to us listing ka detail sheet seedha khol do
  const openListingId = route?.params?.openListingId;
  useEffect(() => {
    if (!openListingId || loading || !listings.length) return;
    const found = listings.find((l) => String(l.id) === String(openListingId));
    if (found) {
      setSelectedImageIndex(0);
      setSelectedProduct(found);
      navigation?.setParams?.({ openListingId: undefined });
    }
  }, [openListingId, loading, listings, navigation]);

  const handleCall = (contact) => {
    const phone = String(contact || '').replace(/\D/g, '');
    if (!phone) { notify('No contact', 'Seller phone number is not available.'); return; }
    const url = `tel:+91${phone}`;
    if (Platform.OS === 'web') { window.open(url); return; }
    Linking.openURL(url);
  };

  const handleWhatsApp = (product) => {
    const phone = String(product?.contact || '').replace(/\D/g, '');
    if (!phone) { notify('No contact', 'Seller phone number is not available.'); return; }
    const msg = encodeURIComponent(`Hi, I am interested in ${product.title}. Price: ${money(product.price)}`);
    const url = `https://wa.me/91${phone}?text=${msg}`;
    if (Platform.OS === 'web') { window.open(url, '_blank'); return; }
    Linking.openURL(url);
  };

  const openEnquiry = async (product) => {
    // ❌ Apne khud ke product par enquiry nahi
    if (isMyProduct(product)) {
      notify('Your product', 'You cannot send an enquiry on your own product.');
      return;
    }
    // ✅ Login ke bina enquiry form nahi khulega — Login screen par bhejo
    let user = null;
    try { user = await UserStore.getCurrentUser(); } catch {}
    if (!user) {
      setSelectedProduct(null);
      notify('Login required', 'Please login to send an enquiry.');
      navigation?.navigate?.('Login');
      return;
    }
    setSelectedProduct(null);
    setEnquiryProduct(product);
  };

  const getSortLabel = () => {
    const option = SORT_OPTIONS.find(opt => opt.id === sortBy);
    return option ? option.label : 'Sort By';
  };

  if (redirectingToSidebar) return null;

  return (
    <View style={[styles.root, nativeDark && { backgroundColor: theme.pageBg }]}>
      <StatusBar barStyle={nativeDark ? 'light-content' : 'dark-content'} backgroundColor={nativeDark ? theme.pageBg : '#fff'} />
      {Platform.OS !== 'android' && <View style={{ height: insets.top, backgroundColor: nativeDark ? theme.pageBg : '#fff' }} />}

      <View style={isWideWeb ? styles.pageRow : { flex: 1 }}>
      <View style={{ flex: 1 }}>
      {/* ── Top bar: common ModuleWebHeader on web (same as Subscription Plans etc.), custom bar on native ── */}
      <ModuleWebHeader
        title="Ecome Marketplace"
        navigation={navigation}
        // goBack() history na ho to chup-chaap fail hota tha — ab history na ho to Home par jaata hai
        onBack={() => smartGoBack(navigation, 'Home')}
        onMenuPress={() => setSidebarVisible(true)}
        rightExtra={
          <TouchableOpacity onPress={() => navigation.navigate('Sell')} style={[styles.sellBtnHeader, isWeb && (isMobileWebDevice() || width <= 640) && { paddingHorizontal: 8, paddingVertical: 5, gap: 2 }]} activeOpacity={0.85}>
            <Ionicons name="add" size={16} color="#fff" />
            <Text style={styles.sellBtnText}>Sell</Text>
          </TouchableOpacity>
        }
      />
      {Platform.OS !== 'web' ? (
<ModuleAndroidHeader title="Ecome Marketplace" onBack={() => smartGoBack(navigation, 'Home')} />
) : null}
{/* White native header removed — red ModuleAndroidHeader hi use hota hai */}
      {/* Search row — header ke neeche, apni line me */}
        <View style={[styles.searchRow, nativeDark && { backgroundColor: theme.pageBg }]}>
        <View style={[styles.searchWrap, { width: '100%' }, isWideWeb && styles.searchWrapWide, nativeDark && { backgroundColor: theme.inputBg, borderColor: theme.cardBorder }]}>
          <Ionicons name="search-outline" size={18} color={nativeDark ? '#ffffff' : '#94a3b8'} />
          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Search products, city or category..."
            placeholderTextColor="#94a3b8"
            returnKeyType="search"
            style={[styles.searchInput, isWideWeb && styles.searchInputWide, nativeDark && { color: theme.text }]}
          />
          {searchQuery ? (
            <TouchableOpacity onPress={() => setSearchQuery('')} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} accessibilityLabel="Clear search">
              <Ionicons name="close-circle" size={18} color={nativeDark ? '#ffffff' : '#94a3b8'} />
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      <ScrollView
        style={[styles.scroll, nativeDark && { backgroundColor: theme.pageBg }]}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 28 }, nativeDark && { backgroundColor: theme.pageBg }]}
        showsVerticalScrollIndicator={false}
      >
        {/* ── Category chips (Mobile only) ── */}
        {!isWideWeb && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
            {categories.map((cat) => {
              const displayName = cat === 'All' ? 'All' : cat.charAt(0).toUpperCase() + cat.slice(1).toLowerCase();
              return (
                <TouchableOpacity
                  key={cat}
                  onPress={() => setActiveCategory(cat)}
                  style={[styles.chip, nativeDark && { backgroundColor: theme.inputBg, borderColor: theme.cardBorder }, activeCategory === cat && styles.chipActive]}
                  activeOpacity={0.8}
                >
                  <Ionicons
                    name={CATEGORY_ICONS[cat] || 'pricetag-outline'}
                    size={15}
                    color={activeCategory === cat ? '#fff' : (nativeDark ? theme.text : BRAND.primary)}
                  />
                  <Text style={[styles.chipText, nativeDark && { color: theme.text }, activeCategory === cat && styles.chipTextActive]}>{displayName}</Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        )}

        <View style={isWideWeb ? styles.bodyRow : null}>
          {/* ── Web sidebar: categories + price + sort ── */}
          {isWideWeb && (
            <View style={styles.sidebar}>
              <Text style={styles.sidebarLabel}>Categories</Text>
              {categories.map((cat) => {
                const displayName = cat === 'All' ? 'All Categories' : cat.charAt(0).toUpperCase() + cat.slice(1).toLowerCase();
                return (
                  <TouchableOpacity
                    key={cat}
                    onPress={() => setActiveCategory(cat)}
                    style={[styles.sidebarItem, activeCategory === cat && styles.sidebarItemActive]}
                    activeOpacity={0.8}
                  >
                    <Text style={[styles.sidebarItemText, activeCategory === cat && styles.sidebarItemTextActive]}>
                      {displayName}
                    </Text>
                  </TouchableOpacity>
                );
              })}

              <Text style={[styles.sidebarLabel, { marginTop: 22 }]}>Price Range</Text>
              <View style={{ marginTop: 4 }}>
                <PriceRangeSlider
                  min={0}
                  max={sliderMax}
                  step={sliderStep}
                  low={sliderLow}
                  high={sliderHigh}
                  onChange={handlePriceChange}
                  activeColor={BRAND.primary}
                />
              </View>

              <Text style={[styles.sidebarLabel, { marginTop: 22 }]}>Sort By</Text>
              {SORT_OPTIONS.map((opt) => (
                <TouchableOpacity
                  key={opt.id}
                  onPress={() => setSortBy(opt.id)}
                  style={[styles.sortItem, sortBy === opt.id && styles.sortItemActive]}
                  activeOpacity={0.8}
                >
                  <Ionicons
                    name={sortBy === opt.id ? 'radio-button-on' : 'radio-button-off'}
                    size={16}
                    color={sortBy === opt.id ? BRAND.primary : '#cbd5e1'}
                  />
                  <Text style={styles.sortItemText}>{opt.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          )}

          {/* ── Main content: results header + grid ── */}
          <View style={{ flex: 1 }}>
            {!!loadError && !loading && (
              <View style={{ backgroundColor: '#fef2f2', borderColor: '#fecaca', borderWidth: 1, borderRadius: 12, padding: 12, marginBottom: 10, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Ionicons name="alert-circle" size={20} color="#dc2626" />
                <Text style={{ flex: 1, color: '#b91c1c', fontSize: 13 }}>{loadError}</Text>
                <TouchableOpacity onPress={() => loadListings(true)} activeOpacity={0.8} style={{ backgroundColor: '#dc2626', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 6 }}>
                  <Text style={{ color: '#fff', fontWeight: '700', fontSize: 12 }}>Retry</Text>
                </TouchableOpacity>
              </View>
            )}
            <View style={[styles.resultsBar, !isWideWeb && showSortDropdown && styles.resultsBarWithOpenMenu, nativeDark && { backgroundColor: theme.pageBg }]}>
              <Text style={[styles.resultsText, nativeDark && { color: theme.textSecondary }]}>
                {loading ? 'Loading…' : `Showing ${filteredListings.length} of ${listings.length} products`}
              </Text>
              {!isWideWeb && (
                <View style={styles.sortDropdownWrap}>
                  <TouchableOpacity
                    style={[styles.sortDropdownBtn, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]}
                    onPress={() => setShowSortDropdown(!showSortDropdown)}
                    activeOpacity={0.85}
                  >
                    <Text style={[styles.sortDropdownText, nativeDark && { color: theme.text }]}>{getSortLabel()}</Text>
                    <Ionicons name="chevron-down" size={16} color={nativeDark ? theme.textSecondary : '#64748b'} />
                  </TouchableOpacity>
                  {showSortDropdown && (
                    <View style={[styles.sortDropdownMenu, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]}>
                      {SORT_OPTIONS.map((opt) => (
                        <TouchableOpacity
                          key={opt.id}
                          style={[styles.sortDropdownItem, nativeDark && { backgroundColor: sortBy === opt.id ? theme.inputBg : theme.card }, sortBy === opt.id && styles.sortDropdownItemActive]}
                          onPress={() => {
                            setSortBy(opt.id);
                            setShowSortDropdown(false);
                          }}
                        >
                          <Text style={[styles.sortDropdownItemText, nativeDark && { color: sortBy === opt.id ? '#f87171' : theme.text }, sortBy === opt.id && styles.sortDropdownItemTextActive]}>
                            {opt.label}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  )}
                </View>
              )}
              {isWideWeb && (
                <View style={styles.sortPills}>
                  {SORT_OPTIONS.map((opt) => (
                    <TouchableOpacity
                      key={opt.id}
                      onPress={() => setSortBy(opt.id)}
                      style={[styles.sortPill, sortBy === opt.id && styles.sortPillActive]}
                      activeOpacity={0.85}
                    >
                      <Text style={[styles.sortPillText, sortBy === opt.id && styles.sortPillTextActive]}>
                        {opt.label}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )}
            </View>

            {loading ? (
              <View style={styles.stateBox}>
                <ActivityIndicator color={BRAND.primary} />
                <Text style={styles.stateText}>Loading products...</Text>
              </View>
            ) : filteredListings.length ? (
              <View style={[styles.listingsGrid, compactCards && styles.listingsGridCompact]}>
                {filteredListings.map((item) => (
                  <TouchableOpacity
                    key={`${item.owner_email}-${item.id}`}
                    dataSet={Platform.OS === 'web' ? { rtiProductCard: '' } : undefined}
                    style={[styles.card, isWideWeb && styles.cardWeb, compactCards && styles.cardCompact, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]}
                    onPress={() => {
                      setSelectedImageIndex(0);
                      setSelectedProduct(item);
                    }}
                    activeOpacity={0.88}
                  >
                    <View>
                      <ProductMedia
                        item={item}
                        onOpen={(index = 0) => {
                          setSelectedImageIndex(index);
                          setSelectedProduct(item);
                        }}
                      />
                      <View style={[styles.verifiedRibbon, compactCards && styles.verifiedRibbonCompact]}>
                        <Text style={styles.verifiedRibbonText}>Verified Seller</Text>
                      </View>
                      {item.in_stock === false ? (
                        <View style={{ position: 'absolute', left: 10, bottom: 10, backgroundColor: '#dc2626', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4 }}>
                          <Text style={{ color: '#fff', fontSize: 10.5, fontWeight: '800' }}>Out of Stock</Text>
                        </View>
                      ) : null}
                    </View>
                    <View style={[styles.cardBody, compactCards && styles.cardBodyCompact, nativeDark && { backgroundColor: theme.card }]}>
                      {item.sector ? (
                        <View style={[styles.categoryPill, compactCards && styles.categoryPillCompact]}>
                          <Text style={styles.categoryPillText}>
                            {item.sector.charAt(0).toUpperCase() + item.sector.slice(1).toLowerCase()}
                          </Text>
                        </View>
                      ) : null}
                      <Text style={[styles.cardTitle, compactCards && styles.cardTitleCompact, nativeDark && { color: theme.text }]} numberOfLines={2}>{item.title}</Text>
                      <Text style={[styles.cardDesc, compactCards && { fontSize: 11.5, lineHeight: 15 }, nativeDark && { color: theme.textSecondary }]} numberOfLines={compactCards ? 1 : 2}>{item.description || 'No description added.'}</Text>
                      {item.city ? (
                        <View style={styles.cardCityRow}>
                          <Ionicons name="location-outline" size={13} color={nativeDark ? '#ffffff' : '#64748b'} />
                          <Text style={[styles.cardCityText, nativeDark && { color: theme.textSecondary }]} numberOfLines={1}>{item.city}</Text>
                        </View>
                      ) : null}
                      <Text style={[styles.cardPrice, compactCards && styles.cardPriceCompact]}>{money(item.price)}</Text>
                      {!isMyProduct(item) ? (
                      <View style={[styles.cardBottomRow, compactCards && styles.cardBottomRowCompact]}>
                        <TouchableOpacity
                          style={styles.callBtn}
                          onPress={(e) => { e.stopPropagation?.(); handleCall(item.contact); }}
                          activeOpacity={0.85}
                        >
                          {compactCards ? null : <Ionicons name="call-outline" size={14} color={BRAND.primaryDark} />}
                          <Text style={[styles.callBtnText, compactCards && styles.btnTextCompact]}>Call</Text>
                        </TouchableOpacity>
<TouchableOpacity
                            style={[styles.enquireBtn, item.in_stock === false && { opacity: 0.45 }]}
                            onPress={(e) => { e.stopPropagation?.(); if (item.in_stock === false) { notify('Out of Stock', 'This product is currently out of stock.'); return; } openEnquiry(item); }}
                            activeOpacity={0.85}
                          >
                            {compactCards ? null : <Ionicons name="chatbubble-ellipses-outline" size={14} color="#fff" />}
                            <Text style={[styles.actionBtnText, compactCards && styles.btnTextCompact]}>Enquire</Text>
                          </TouchableOpacity>
                      </View>
                      ) : null}
                    </View>
                  </TouchableOpacity>
                ))}
              </View>
            ) : (
              <View style={styles.stateBox}>
                <Ionicons name="basket-outline" size={28} color={nativeDark ? '#ffffff' : '#94a3b8'} />
                <Text style={[styles.emptyTitle, nativeDark && { color: theme.text }]}>No products found</Text>
                <Text style={[styles.stateText, nativeDark && { color: theme.textSecondary }]}>Try changing your filters, or check back later for new listings.</Text>
              </View>
            )}
          </View>
        </View>
      </ScrollView>
      </View>
      </View>

      <Modal
        visible={Boolean(selectedProduct)}
        transparent
        animationType="slide"
        onRequestClose={() => setSelectedProduct(null)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setSelectedProduct(null)}>
          <Pressable style={[styles.detailSheet, isWideModal && styles.detailSheetWide, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]} onPress={() => {}}>
            {selectedProduct ? (
              <>
                <TouchableOpacity
                  style={styles.modalCloseBtn}
                  onPress={() => setSelectedProduct(null)}
                  activeOpacity={0.8}
                >
                  <Ionicons name="close" size={18} color={nativeDark ? '#ffffff' : '#64748b'} />
                </TouchableOpacity>
                {isWideModal ? (
                  <View style={styles.modalWideRow}>
                    <View style={styles.modalWideLeft}>
                      <ProductGallery
                        item={selectedProduct}
                        selectedIndex={selectedImageIndex}
                        onSelectIndex={setSelectedImageIndex}
                        compact
                      />
                    </View>
                    <View style={styles.modalWideRight}>
                  <View style={[isWideModal ? styles.modalProductInfoWide : styles.modalProductInfo, nativeDark && { backgroundColor: theme.card }]}>
                    <View style={styles.modalTitlePriceRow}>
                      <Text style={[styles.modalProductTitle, nativeDark && { color: theme.text }]}>{selectedProduct.title || 'Untitled Product'}</Text>
                      <View style={styles.modalPriceBadge}>
                        <Text style={styles.modalPriceText}>{money(selectedProduct.price)}</Text>
                      </View>
                    </View>
                    <View style={styles.modalMetaChipsRow}>
                      {selectedProduct.sector ? (
                        <View style={styles.metaChip}>
                          <Ionicons name="grid-outline" size={12} color="#0369a1" />
                          <Text style={[styles.metaChipText, nativeDark && { color: theme.textSecondary }]}>
                            {selectedProduct.sector.charAt(0).toUpperCase() + selectedProduct.sector.slice(1).toLowerCase()}
                          </Text>
                        </View>
                      ) : null}
                      {selectedProduct.city ? (
                        <View style={styles.metaChip}>
                          <Ionicons name="location-outline" size={12} color="#0369a1" />
                          <Text style={[styles.metaChipText, nativeDark && { color: theme.textSecondary }]}>{selectedProduct.city}</Text>
                        </View>
                      ) : null}
                      {selectedProduct.in_stock === false ? (
                        <View style={[styles.metaChip, { backgroundColor: '#fef2f2', borderColor: '#fecaca' }]}>
                          <Ionicons name="close-circle-outline" size={12} color="#dc2626" />
                          <Text style={[styles.metaChipText, { color: '#dc2626', fontWeight: '800' }]}>Out of Stock</Text>
                        </View>
                      ) : (
                        <View style={[styles.metaChip, { backgroundColor: '#f0fdf4', borderColor: '#bbf7d0' }]}>
                          <Ionicons name="checkmark-circle-outline" size={12} color="#16a34a" />
                          <Text style={[styles.metaChipText, { color: '#166534', fontWeight: '800' }]}>In Stock</Text>
                        </View>
                      )}
                    </View>
                    {selectedProduct.description ? (
                      <View style={styles.modalDescSection}>
                        <Text style={[styles.modalSectionLabel, nativeDark && { color: theme.text }]}>Description</Text>
                        <Text style={[styles.modalDescText, nativeDark && { color: theme.textSecondary }]} numberOfLines={isWideModal ? 4 : undefined}>{selectedProduct.description}</Text>
                      </View>
                    ) : null}
                    <View style={styles.modalInfoGrid}>
                      <InfoRow icon="location-outline" label="City" value={selectedProduct.city} />
                      <InfoRow icon="person-outline" label="Seller" value={selectedProduct.owner_name || selectedProduct.author_name} />
                      <InfoRow icon="call-outline" label="Contact" value={selectedProduct.contact} />
                      <InfoRow icon="time-outline" label="Listed" value={selectedProduct.createdAt ? getRelativeTime(selectedProduct.createdAt) : null} />
                    </View>
                    {!isMyProduct(selectedProduct) ? (
                    <>
                    <View style={styles.modalActions}>
                      <TouchableOpacity style={styles.modalCallBtn} onPress={() => handleCall(selectedProduct.contact)} activeOpacity={0.85}>
                        <Ionicons name="call" size={18} color="#dc2626" />
                        <Text style={[styles.modalActionText, { color: '#dc2626' }]}>Call Seller</Text>
                      </TouchableOpacity>
                      <TouchableOpacity style={styles.modalWhatsappBtn} onPress={() => handleWhatsApp(selectedProduct)} activeOpacity={0.85}>
                        <Ionicons name="logo-whatsapp" size={18} color="#fff" />
                        <Text style={styles.modalActionText}>WhatsApp</Text>
                      </TouchableOpacity>
                    </View>
                    <TouchableOpacity style={[styles.modalEnquiryBtn, selectedProduct.in_stock === false && { opacity: 0.45 }]} onPress={() => (selectedProduct.in_stock === false ? notify('Out of Stock', 'This product is currently out of stock.') : openEnquiry(selectedProduct))} activeOpacity={0.85}>
                      <Ionicons name="send" size={18} color="#fff" />
                      <Text style={styles.modalActionText}>Send Enquiry</Text>
                    </TouchableOpacity>
                    </>
                    ) : null}
                  </View>
                    </View>
                  </View>
                ) : (
                  <>
                  <ScrollView style={{ flexShrink: 1 }} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 16 }}>
                  <ProductGallery
                    item={selectedProduct}
                    selectedIndex={selectedImageIndex}
                    onSelectIndex={setSelectedImageIndex}
                  />
                  <View style={[isWideModal ? styles.modalProductInfoWide : styles.modalProductInfo, nativeDark && { backgroundColor: theme.card }]}>
                    <View style={styles.modalTitlePriceRow}>
                      <Text style={[styles.modalProductTitle, nativeDark && { color: theme.text }]}>{selectedProduct.title || 'Untitled Product'}</Text>
                      <View style={styles.modalPriceBadge}>
                        <Text style={styles.modalPriceText}>{money(selectedProduct.price)}</Text>
                      </View>
                    </View>
                    <View style={styles.modalMetaChipsRow}>
                      {selectedProduct.sector ? (
                        <View style={styles.metaChip}>
                          <Ionicons name="grid-outline" size={12} color="#0369a1" />
                          <Text style={[styles.metaChipText, nativeDark && { color: theme.textSecondary }]}>
                            {selectedProduct.sector.charAt(0).toUpperCase() + selectedProduct.sector.slice(1).toLowerCase()}
                          </Text>
                        </View>
                      ) : null}
                      {selectedProduct.city ? (
                        <View style={styles.metaChip}>
                          <Ionicons name="location-outline" size={12} color="#0369a1" />
                          <Text style={[styles.metaChipText, nativeDark && { color: theme.textSecondary }]}>{selectedProduct.city}</Text>
                        </View>
                      ) : null}
                      {selectedProduct.in_stock === false ? (
                        <View style={[styles.metaChip, { backgroundColor: '#fef2f2', borderColor: '#fecaca' }]}>
                          <Ionicons name="close-circle-outline" size={12} color="#dc2626" />
                          <Text style={[styles.metaChipText, { color: '#dc2626', fontWeight: '800' }]}>Out of Stock</Text>
                        </View>
                      ) : (
                        <View style={[styles.metaChip, { backgroundColor: '#f0fdf4', borderColor: '#bbf7d0' }]}>
                          <Ionicons name="checkmark-circle-outline" size={12} color="#16a34a" />
                          <Text style={[styles.metaChipText, { color: '#166534', fontWeight: '800' }]}>In Stock</Text>
                        </View>
                      )}
                    </View>
                    {selectedProduct.description ? (
                      <View style={styles.modalDescSection}>
                        <Text style={[styles.modalSectionLabel, nativeDark && { color: theme.text }]}>Description</Text>
                        <Text style={[styles.modalDescText, nativeDark && { color: theme.textSecondary }]} numberOfLines={isWideModal ? 4 : undefined}>{selectedProduct.description}</Text>
                      </View>
                    ) : null}
                    <View style={styles.modalInfoGrid}>
                      <InfoRow icon="location-outline" label="City" value={selectedProduct.city} />
                      <InfoRow icon="person-outline" label="Seller" value={selectedProduct.owner_name || selectedProduct.author_name} />
                      <InfoRow icon="call-outline" label="Contact" value={selectedProduct.contact} />
                      <InfoRow icon="time-outline" label="Listed" value={selectedProduct.createdAt ? getRelativeTime(selectedProduct.createdAt) : null} />
                    </View>
                  </View>
                  </ScrollView>
                  <View style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: sheetBottomPad, backgroundColor: nativeDark ? theme.card : '#fff', borderTopWidth: 1, borderTopColor: nativeDark ? theme.cardBorder : '#e2e8f0' }}>
                    {!isMyProduct(selectedProduct) ? (
                    <>
                    <View style={styles.modalActions}>
                      <TouchableOpacity style={styles.modalCallBtn} onPress={() => handleCall(selectedProduct.contact)} activeOpacity={0.85}>
                        <Ionicons name="call" size={18} color="#dc2626" />
                        <Text style={[styles.modalActionText, { color: '#dc2626' }]}>Call Seller</Text>
                      </TouchableOpacity>
                      <TouchableOpacity style={styles.modalWhatsappBtn} onPress={() => handleWhatsApp(selectedProduct)} activeOpacity={0.85}>
                        <Ionicons name="logo-whatsapp" size={18} color="#fff" />
                        <Text style={styles.modalActionText}>WhatsApp</Text>
                      </TouchableOpacity>
                    </View>
                    <TouchableOpacity style={[styles.modalEnquiryBtn, selectedProduct.in_stock === false && { opacity: 0.45 }]} onPress={() => (selectedProduct.in_stock === false ? notify('Out of Stock', 'This product is currently out of stock.') : openEnquiry(selectedProduct))} activeOpacity={0.85}>
                      <Ionicons name="send" size={18} color="#fff" />
                      <Text style={styles.modalActionText}>Send Enquiry</Text>
                    </TouchableOpacity>
                    </>
                    ) : null}
                  </View>
                  </>
                )}
              </>
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>

      <EnquiryFormModal
        product={enquiryProduct}
        onClose={() => setEnquiryProduct(null)}
        onSaved={loadListings}
      />

      <Sidebar
        visible={sidebarVisible}
        onClose={() => setSidebarVisible(false)}
        activeItem="eCome Marketplace"
      />
    </View>
  );
}

// iOS pe bhi Android jaisa Roboto: 'System' font ko weight ke hisaab se loaded Roboto variant se badalta hai
const withRobotoOnIOS = (obj) => {
  if (Platform.OS !== 'ios') return obj;
  const out = {};
  Object.keys(obj).forEach((k) => {
    const st = obj[k];
    if (st && typeof st === 'object' && st.fontFamily === 'System') {
      const w = String(st.fontWeight || '400');
      const family = (w === 'bold' || Number(w) >= 700) ? 'Roboto_700Bold' : (Number(w) >= 500 ? 'Roboto_500Medium' : 'Roboto_400Regular');
      out[k] = { ...st, fontFamily: family, fontWeight: 'normal' };
    } else {
      out[k] = st;
    }
  });
  return out;
};

const styles = StyleSheet.create(withRobotoOnIOS({
  root: { flex: 1, backgroundColor: '#f8fafc' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minWidth: Platform.OS === 'web' ? 'auto' : 'auto',
  },
  headerCenter: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: 12,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  brandIcon: {
    width: 30,
    height: 30,
    borderRadius: 9,
    backgroundColor: BRAND.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: BRAND.ink,
   fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : 'Roboto_700Bold',
  },
  searchWrap: {
    // flexGrow/flexBasis fixed: pehle `flex:1` + inline `flex:0` se box mobile web par sikud kar line ban jata tha
    flexGrow: 0,
    flexShrink: 0,
    flexBasis: 'auto',
    maxWidth: 640,
    height: 46,
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 999,
    paddingHorizontal: 18,
    ...(Platform.OS === 'web' ? { boxShadow: '0 2px 10px rgba(15,23,42,0.06)' } : { elevation: 2 }),
  },
  searchWrapWide: {
    maxWidth: 720,
    height: 50,
    paddingHorizontal: 22,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    height: 44,
    fontSize: 14.5,
    color: BRAND.ink,
    padding: 0,
    backgroundColor: 'transparent',
    ...(Platform.OS === 'web' ? { outlineStyle: 'none', outlineWidth: 0 } : {}),
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_400Regular',
  },
  searchInputWide: {
    fontSize: 15.5,
  },
  sellBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: BRAND.primary,
    borderRadius: 10,
    paddingHorizontal: 13,
    paddingVertical: 9,
  },
  sellBtnHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(255,255,255,0.18)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.4)',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  searchRow: {
    flexShrink: 0,
    width: '100%',
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 10,
    alignItems: Platform.OS === 'web' ? 'center' : 'stretch',
  },
  sellBtnText: {
    color: '#fff',
    fontWeight: '800',
    fontSize: 13,
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_900Black',
  },
  pageRow: { flex: 1, flexDirection: 'row' },
  scroll: { flex: 1 },
  content: {
    padding: 16,
    maxWidth: 1380,
    width: '100%',
    alignSelf: 'center',
  },
  // ── Hero banner — coded design ──
  heroBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#b91c1c',
    backgroundImage: 'linear-gradient(90deg, #7f1d1d 0%, #b91c1c 100%)',
    borderRadius: 16,
    padding: 22,
  },
  heroBannerLeft: { flex: 1, paddingRight: 12 },
  heroBannerLabel: { color: '#fecaca', fontSize: 12, fontWeight: '800', letterSpacing: 1, marginBottom: 6 },
  heroBannerTitle: { color: '#fff', fontSize: 22, fontWeight: '800', marginBottom: 6 },
  heroBannerSubtitle: { color: '#fecaca', fontSize: 13, fontWeight: '500' },
  heroBannerIconWrap: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: 'rgba(255,255,255,0.15)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroStatsRow: {
    backgroundColor: '#fff',
    borderRadius: 14,
    padding: 14,
    marginTop: -20,
    marginBottom: 16,
    gap: 12,
    ...Platform.select({
      web: { boxShadow: '0 8px 24px rgba(15,23,42,0.08)' },
      default: { elevation: 3 },
    }),
  },
  heroStatsRowWide: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  heroStatItem: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
  heroStatTitle: { fontSize: 13, fontWeight: '700', color: '#0f172a' },
  heroStatSubtitle: { fontSize: 11, color: '#64748b', marginTop: 2 },
  // ── Category chips ──
  chipRow: {
    gap: 8,
    paddingHorizontal: 16,
    paddingBottom: 14,
    flexDirection: 'row',
    flexWrap: Platform.OS === 'web' ? 'nowrap' : 'wrap',
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: BRAND.line,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  chipActive: { backgroundColor: BRAND.primary, borderColor: BRAND.primary },
  chipText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#334155',
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_700Bold',
  },
  chipTextActive: { color: '#fff' },

  // ── Web sidebar + filters ──
  bodyRow: { flexDirection: 'row', gap: 24, alignItems: 'flex-start' },
  sidebar: {
    width: 250,
    flexShrink: 0,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: BRAND.line,
    borderRadius: 8,
    padding: 18,
  },
  sidebarLabel: {
    fontSize: 19,
    fontWeight: '700',
    color: BRAND.ink,
    marginBottom: 10,
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_700Bold',
  },
  sidebarItem: { paddingVertical: 9, paddingHorizontal: 10, borderRadius: 5 },
  sidebarItemActive: { backgroundColor: BRAND.primaryLight },
  sidebarItemText: {
    fontSize: 14,
    color: '#475569',
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_400Regular',
  },
  sidebarItemTextActive: { color: BRAND.primaryDark, fontWeight: '700' },
  priceRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  priceInputWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderColor: BRAND.line,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 7,
    backgroundColor: '#f8fafc',
  },
  priceRs: {
    fontSize: 11,
    color: '#94a3b8',
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_400Regular',
  },
  priceInput: {
    flex: 1,
    fontSize: 12,
    color: BRAND.ink,
    padding: 0,
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_400Regular',
  },
  sortItem: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 7 },
  sortItemActive: {},
  sortItemText: {
    fontSize: 12.5,
    color: '#475569',
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_400Regular',
  },
  applyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: BRAND.primary,
    borderRadius: 5,
    paddingVertical: 11,
    marginTop: 22,
  },
  applyBtnText: {
    color: '#fff',
    fontWeight: '800',
    fontSize: 13,
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_900Black',
  },

  // ── Results bar ──
  resultsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
    flexWrap: 'wrap',
    gap: 10,
  },
  resultsBarWithOpenMenu: {
    position: 'relative',
    zIndex: 1,
  },
  resultsText: {
    fontSize: 13,
    color: '#64748b',
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_400Regular',
  },
  sortPills: { flexDirection: 'row', gap: 8 },
  sortPill: {
    borderWidth: 1,
    borderColor: BRAND.line,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: '#fff',
  },
  sortPillActive: { backgroundColor: BRAND.primaryLight, borderColor: BRAND.primaryBorder },
  sortPillText: {
    fontSize: 11.5,
    color: '#64748b',
    fontWeight: '600',
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_700Bold',
  },
  sortPillTextActive: { color: BRAND.primaryDark, fontWeight: '800' },

  // ── Sort Dropdown (Mobile) ──
  sortDropdownWrap: {
    position: 'relative',
    zIndex: 10,
  },
  sortDropdownBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderColor: BRAND.line,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: '#fff',
  },
  sortDropdownText: {
    fontSize: 13,
    color: '#334155',
    fontWeight: '600',
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_700Bold',
  },
  sortDropdownMenu: {
    position: 'absolute',
    top: 40,
    right: 0,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: BRAND.line,
    borderRadius: 8,
    padding: 4,
    minWidth: 180,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
  },
  sortDropdownItem: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 6,
  },
  sortDropdownItemActive: {
    backgroundColor: BRAND.primaryLight,
  },
  sortDropdownItemText: {
    fontSize: 13,
    color: '#475569',
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_400Regular',
  },
  sortDropdownItemTextActive: {
    color: BRAND.primaryDark,
    fontWeight: '700',
  },

  listingsGrid: {
    position: 'relative',
    zIndex: 0,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 16,
  },

  // ── Compact (mobile): ek line me 2 chhote cards ──
  listingsGridCompact: { gap: 0, columnGap: 0, rowGap: 10, justifyContent: 'space-between' },
  cardCompact: {
    width: '48.5%',
    marginBottom: 0,
    borderRadius: 10,
  },
  cardBodyCompact: { padding: 8 },
  categoryPillCompact: { paddingHorizontal: 6, paddingVertical: 2, marginBottom: 4 },
  cardTitleCompact: { fontSize: 13, lineHeight: 17 },
  cardPriceCompact: { fontSize: 13.5, marginTop: 3 },
  cardBottomRowCompact: { gap: 6, marginTop: 8 },
  btnTextCompact: { fontSize: 11.5 },
  verifiedRibbonCompact: { top: 6, left: 6, paddingHorizontal: 5, paddingVertical: 2 },

  card: {
    backgroundColor: '#fff',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    overflow: 'hidden',
    width: Platform.OS === 'android' ? '100%' : (Platform.OS === 'web' ? 'calc(50% - 8px)' : '100%'),
    ...(Platform.OS !== 'web' ? { marginBottom: 14 } : {}),
  },
  cardWeb: {
    width: 'calc(25% - 12px)',
  },

  cardImage: {
    width: '100%',
    aspectRatio: 4 / 3,
    backgroundColor: '#dcfce7',
  },
  cardMediaFallback: {
    width: '100%',
    aspectRatio: 4 / 3,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#f1f5f9',
    gap: 8,
  },

  noImageText: {
    fontSize: 13,
    color: '#94a3b8',
    fontWeight: '500',
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_500Medium',
  },

  photoCountBadge: {
    position: 'absolute',
    bottom: 10,
    right: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(15,23,42,0.75)',
    borderRadius: 20,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  photoCountText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '700',
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_700Bold',
  },

  verifiedRibbon: {
    position: 'absolute',
    top: 10,
    left: 10,
    backgroundColor: BRAND.primaryDark,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  verifiedRibbonText: {
    color: '#fff',
    fontSize: 10.5,
    fontWeight: '800',
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_900Black',
  },
  wishlistBtn: {
    position: 'absolute',
    top: 10,
    right: 10,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 4,
    elevation: 2,
  },
heroBannerImage: {
  width: '100%',
    ...(Platform.OS === 'web' ? { height: 350 } : {}),
  aspectRatio: Platform.OS === 'web' ? 5.55 : 1314 / 370,
  borderRadius: 16,
  marginBottom: 16,
},
  categoryPill: {
    alignSelf: 'flex-start',
    backgroundColor: BRAND.primaryLight,
    borderRadius: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    marginBottom: 6,
  },
  categoryPillText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: BRAND.primaryDark,
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_700Bold',
  },
  cardBody: { padding: 12 },
  cardTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0f172a',
    lineHeight: 21,
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_900Black',
  },
  cardMeta: {
    fontSize: 11.5,
    color: '#94a3b8',
    marginTop: 3,
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_400Regular',
  },
  cardCityRow: { flexDirection: 'row', alignItems: 'center', marginTop: 4 },
  cardCityText: {
    flex: 1,
    marginLeft: 3,
    fontSize: 12,
    color: '#64748b',
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_400Regular',
  },
  cardPrice: {
    fontSize: 14.5,
    fontWeight: '900',
    color: BRAND.primaryDark,
    marginTop: 5,
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_900Black',
  },
  cardDesc: {
    fontSize: 12.5,
    color: '#64748b',
    lineHeight: 18,
    marginTop: 6,
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_400Regular',
  },

  cardBottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 10,
  },
  callBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    backgroundColor: BRAND.primaryLight,
    borderRadius: 5,
    paddingVertical: 8,
    paddingHorizontal: 6,
  },
  callBtnText: {
    color: BRAND.primaryDark,
    fontWeight: '700',
    fontSize: 12,
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_700Bold',
  },
  myProductPill: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5,
    paddingVertical: 8, borderRadius: 5, backgroundColor: '#fef2f2', borderWidth: 1, borderColor: '#fecaca',
  },
  myProductPillText: { color: '#b91c1c', fontSize: 12.5, fontWeight: '800' },
  modalMineBtn: { backgroundColor: '#fef2f2', borderWidth: 1, borderColor: '#fecaca' },
  enquireBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    backgroundColor: BRAND.primaryDark,
    borderRadius: 5,
    paddingVertical: 8,
    paddingHorizontal: 6,
  },
  actionBtnText: {
    color: '#fff',
    fontWeight: '700',
    fontSize: 12,
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_700Bold',
  },

  stateBox: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    backgroundColor: '#fff',
  },
  stateText: {
    marginTop: 8,
    color: '#64748b',
    textAlign: 'center',
    lineHeight: 20,
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_400Regular',
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '900',
    color: '#0f172a',
    marginTop: 8,
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_900Black',
  },

  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.55)',
    justifyContent: Platform.OS === 'web' ? 'center' : 'flex-end',
    alignItems: 'center',
  },
  detailSheet: {
    width: '100%',
    maxWidth: 520,
    maxHeight: '92%',
    backgroundColor: '#f8fafc',
    borderRadius: Platform.OS === 'web' ? 20 : 0,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    overflow: 'hidden',
  },
  modalCloseBtn: {
    position: 'absolute',
    top: 6,
    right: 8,
    zIndex: 10,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  detailSheetWide: { maxWidth: 880, maxHeight: '92%' },
  modalWideRow: { flexDirection: 'row', alignItems: 'stretch' },
  modalWideLeft: { width: '46%', backgroundColor: '#f0fdf4' },
  modalWideRight: { flex: 1, backgroundColor: '#fff', justifyContent: 'center' },
  modalProductInfoWide: { backgroundColor: '#fff', padding: 18, paddingTop: 38 },
  galleryItemCompact: { width: '100%', aspectRatio: 1, backgroundColor: '#f0fdf4', overflow: 'hidden' },
  gallery: { width: '100%', backgroundColor: '#f0fdf4' },
  galleryArrow: {
    position: 'absolute', top: '50%', marginTop: -19, width: 38, height: 38, borderRadius: 19,
    backgroundColor: 'rgba(255,255,255,0.92)', alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: 'rgba(15,23,42,0.08)', zIndex: 5,
    ...(Platform.OS === 'web' ? { cursor: 'pointer', boxShadow: '0 2px 8px rgba(0,0,0,0.18)' } : { elevation: 3 }),
  },
  galleryArrowLeft: { left: 10 },
  galleryArrowRight: { right: 10 },
  galleryItem: { width: '100%', aspectRatio: 4 / 3 },
  modalProductImage: { width: '100%', height: '100%', backgroundColor: '#dcfce7' },
  modalProductImageFallback: {
    width: '100%',
    height: '100%',
    backgroundColor: '#f0fdf4',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalThumbRow: { paddingHorizontal: 12, paddingVertical: 10, gap: 8 },
  modalThumbWrap: {
    width: 74,
    height: 58,
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: '#dcfce7',
    borderWidth: 2,
    borderColor: 'transparent',
  },
  modalThumbWrapActive: { borderColor: '#dc2626' },
  modalThumbImage: { width: '100%', height: '100%' },
  modalThumbFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#f0fdf4',
  },
  videoLabel: {
    marginTop: 8,
    fontSize: 12,
    color: '#16a34a',
    fontWeight: '700',
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_700Bold',
  },
  imageCounter: {
    position: 'absolute',
    right: 12,
    bottom: 12,
    backgroundColor: 'rgba(15,23,42,0.75)',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  imageCounterText: {
    color: '#fff',
    fontSize: 11,
    fontWeight: '800',
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_900Black',
  },
  modalProductInfo: {
    backgroundColor: '#fff',
    padding: 16,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderTopWidth: 0,
  },
  modalTitlePriceRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
    marginTop: 4,
  },
  modalProductTitle: {
    flex: 1,
    fontSize: 20,
    fontWeight: '900',
    color: '#0f172a',
    lineHeight: 26,
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_900Black',
  },
  modalPriceBadge: {
    backgroundColor: '#fef2f2',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: '#fecaca',
  },
  modalPriceText: {
    fontSize: 16,
    fontWeight: '900',
    color: '#dc2626',
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_900Black',
  },
  modalMetaChipsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10, marginBottom: 14 },
  metaChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#eff6ff',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderWidth: 1,
    borderColor: '#bfdbfe',
  },
  metaChipText: {
    fontSize: 12,
    color: '#0369a1',
    fontWeight: '600',
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_700Bold',
  },
  modalDescSection: { marginBottom: 14 },
  modalSectionLabel: {
    fontSize: 12,
    fontWeight: '800',
    color: '#94a3b8',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginBottom: 6,
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_900Black',
  },
  modalDescText: {
    fontSize: 14,
    color: '#334155',
    lineHeight: 21,
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_400Regular',
  },
  modalInfoGrid: { gap: 8, marginBottom: 16 },
  infoRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  infoIconWrap: {
    width: 22,
    height: 22,
    borderRadius: 6,
    backgroundColor: '#f0fdf4',
    alignItems: 'center',
    justifyContent: 'center',
  },
  infoLabel: {
    fontSize: 13,
    color: '#94a3b8',
    fontWeight: '600',
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_700Bold',
  },
  infoValue: {
    fontSize: 13,
    color: '#0f172a',
    fontWeight: '700',
    flex: 1,
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_700Bold',
  },
  modalActions: { flexDirection: 'row', gap: 10, marginTop: 4 },
  modalCallBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fecaca',
    borderRadius: 14,
    paddingVertical: 14,
  },
  modalWhatsappBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#dc2626',
    borderRadius: 14,
    paddingVertical: 14,
  },
  modalEnquiryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#dc2626',
    borderRadius: 14,
    paddingVertical: 14,
    marginTop: 10,
  },
  modalActionText: {
    color: '#fff',
    fontWeight: '900',
    fontSize: 14,
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_900Black',
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 12,
    paddingRight: 52,
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
  },
  sheetTitle: {
    fontSize: 16,
    fontWeight: '900',
    color: '#0f172a',
    flex: 1,
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_900Black',
  },
  formContent: { padding: 16, paddingBottom: 32 },
  productInfoBox: {
    backgroundColor: '#fef2f2',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#fecaca',
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  productInfoLabel: {
    fontSize: 11,
    color: '#dc2626',
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginBottom: 2,
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_700Bold',
  },
  productInfoValue: {
    fontSize: 15,
    color: '#0f172a',
    fontWeight: '800',
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_900Black',
  },
  formLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: '#334155',
    marginBottom: 8,
    marginTop: 14,
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_700Bold',
  },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 12,
    backgroundColor: '#fff',
    paddingHorizontal: 14,
    paddingVertical: 2,
  },
  input: {
    flex: 1,
    fontSize: 15,
    color: '#0f172a',
    paddingVertical: 12,
    outlineStyle: 'none',
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_400Regular',
  },
  textArea: {
    minHeight: 90,
    textAlignVertical: 'top',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 12,
    backgroundColor: '#fff',
    paddingHorizontal: 14,
  },
  submitEnquiryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#dc2626',
    borderRadius: 14,
    paddingVertical: 16,
    marginTop: 20,
  },
  submitEnquiryText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '900',
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : Platform.OS === 'android' ? 'Roboto' : 'Roboto_900Black',
  },
}));
