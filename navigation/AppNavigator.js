import React, { useEffect, useRef, useState } from 'react';
import { Alert, BackHandler, Platform } from 'react-native';
import { DarkTheme, DefaultTheme, NavigationContainer } from '@react-navigation/native';
import { navigationRef } from '../utils/navigationRef';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { webScreenLayout } from '../styles/WebMotion';
import PaymentHistoryScreen from '../pages/Paymenthistoryscreen';
import HomeScreen from '../screens/HomeScreen';
import AllAdsScreen from '../screens/AllAdsScreen';
import AllNewsScreen from '../screens/AllNewsScreen';
import AboutScreen from '../screens/AboutScreen';
import ContactScreen from '../screens/ContactScreen';
import WhatIsRTIScreen from '../screens/WhatIsRTIScreen';
import ImportantLawsScreen from '../screens/ImportantLawsScreen';
import NewsDetailsScreen from '../screens/NewsDetailsScreen';
import FeedScreen from '../screens/FeedScreen';
import LoginScreen from '../auth/LoginScreen';
import RegisterScreen from '../auth/RegisterScreen';
import StateSelectScreen from '../auth/StateSelectScreen';
import DistrictSelectScreen from '../auth/DistrictSelectScreen';
import TalukaSelectScreen from '../auth/TalukaSelectScreen';
import VillageSelectScreen from '../auth/VillageSelectScreen';
import ForgotPasswordScreen from '../auth/ForgotPasswordScreen';
import ResetPasswordScreen from '../auth/ResetPasswordScreen';
// import DashboardScreen from '../pages/DashboardScreen';
import ProfileScreen from '../pages/ProfileScreen';
import MyNetworkScreen from '../pages/MyNetworkScreen';
import WalletScreen from '../pages/WalletScreen';
import WithdrawScreen from '../pages/WithdrawScreen';
import SubscriptionPlansScreen from '../pages/SubscriptionPlansScreen';
import SubscriptionPlanDetailsScreen from '../pages/SubscriptionPlanDetailsScreen';
import NewsFeedScreen from '../pages/NewsFeedScreen';
import AddNewsScreen from '../pages/Addnewsscreen';
import EPaperScreen from '../pages/EPaperScreen';
import LiveStreamingScreen from '../pages/LiveStreamingScreen';
import LiveBroadcastScreen from '../pages/LiveBroadcastScreen';
import CertificationScreen from '../pages/CertificationScreen';
import MyAttemptsScreen from '../pages/MyAttemptsScreen';
import NotificationsScreen from '../pages/NotificationsScreen';
import SettingsScreen from '../pages/SettingsScreen';
import BlockedUsersScreen from '../pages/BlockedUsersScreen';
import MyAdSubscriptionScreen from '../pages/MyAdSubscriptionScreen';
import MyEcomSubscriptionScreen from '../pages/MyEcomSubscriptionScreen';
import MyQuizSubscriptionScreen from '../pages/MyQuizSubscriptionScreen';
import MySubscriptionsScreen from '../pages/MySubscriptionsScreen';
import ViewMemberScreen from '../pages/ViewMemberScreen';
import EditMemberScreen from '../pages/EditMemberScreen';
import PaymentScreen from '../pages/PaymentScreen';
import AttemptQuizScreen from '../pages/AttemptQuizScreen';
import QuizResultScreen from '../pages/QuizResultScreen';
import CertificatePreviewScreen from '../pages/CertificatePreviewScreen';
import UserPublicProfileScreen from '../pages/UserPublicProfileScreen';
import VerifyMemberScreen from '../pages/VerifyMemberScreen';
import QuickMenuScreen from '../screens/QuickMenuScreen';
import ReferScreen from '../screens/ReferScreen';
import ChangeLocationScreen from '../screens/ChangeLocationScreen';
import AdvertiseScreen from '../screens/AdvertiseScreen';
import ChoosePlanScreen from '../screens/ChoosePlanScreen';
import PurchaseBlueTickScreen from '../screens/PurchaseBlueTickScreen';
import CommerceAdsCenterScreen from '../pages/CommerceAdsCenterScreen';
import EcomeScreen from '../screens/EcomeScreen';
import SellScreen from '../screens/SellScreen';
import FarmingBuyScreen from '../screens/FarmingBuyScreen';
import AdPlansScreen from '../pages/AdPlansScreen';
import MyAdsScreen   from '../pages/MyAdsScreen';
import SellerEnquiryDashboardScreen from '../pages/SellerEnquiryDashboardScreen';
import MyEnquiriesScreen from '../pages/MyEnquiriesScreen';
import MyListingsScreen from '../pages/MyListingsScreen';
import SellerReportsScreen from '../pages/SellerReportsScreen';
import NewspaperPage from '../pages/NewspaperPage';
import NewspaperList from '../screens/NewspaperList';
// ❌ REMOVED: '../pages/PreviewScreen' file project me exist nahi karti (bundling error de rahi thi)
import QuizSubscriptionScreen from '../screens/QuizSubscriptionScreen';
import EcomSubscriptionScreen from '../screens/EcomSubscriptionScreen';
import LegalPolicyScreen from '../pages/LegalPolicyScreen';
import AdLeadResponseScreen from '../screens/AdLeadResponseScreen';
import IdCardVerifyScreen from '../screens/IdCardVerifyScreen';
import QrScannerScreen from '../screens/Qrscannerscreen';
import ChatListScreen from '../pages/ChatListScreen';
import ChatConversationScreen from '../pages/ChatConversationScreen';
import GroupInfoScreen from '../pages/GroupInfoScreen';
import OtpScreen from '../auth/OtpScreen';
import InfoPageScreen from '../screens/InfoPageScreen';
import { linkingConfig, webDocumentTitle } from './linkingConfig';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';

const MENU_PROTECTED_SCREENS = new Set([
  'QuickMenu',
  'Profile',
  'Add News',
  'My News',
  'News Feed',
  'My Network',
  'Wallet',
  'Withdraw',
  'Subscription Plans',
  'SubscriptionPlanDetails',
  'My Subscriptions',
  'Live Streaming',
  'Start Live',
  'Certification',
  'MyAttempts',
  'Notifications',
  'Settings',
  'PaymentHistory',
  'BlockedUsersScreen',
  'My Ads Subscription',
  'My Ecom Subscription',
  'My Quiz Subscription',
  'MyAds',
  'MyListings',
  'SellerEnquiryDashboard',
  'SellerReports',
  'MyEnquiries',
  'ViewMember',
  'EditMember',
  'VerifyMember',
  'Payment',
  'AttemptQuiz',
  'QuizResult',
  'CertificatePreview',
  'CommerceAdsCenter',
  'AdPlans',
  'ChoosePlan',
  'PurchaseBlueTick',
  'QuizSubscription',
  'EcomSubscription',
  'ChatList',
  'ChatConversation',
  'GroupInfo',
]);

const Stack = createNativeStackNavigator();
const NAVIGATION_STATE_KEY = 'rti-news-navigation-state';

export default function AppNavigator() {
  const { isDark } = useTheme();
  const exitDialogVisibleRef = useRef(false);
  const [isNavStateReady, setIsNavStateReady] = useState(false);
  const { isLoggedIn, isAuthLoading } = useAuth();

  const enforceAuth = () => {
    if (isAuthLoading) return;
    if (!isLoggedIn) {
      if (!navigationRef.isReady()) return;
      const currentRoute = navigationRef.getCurrentRoute();
      if (!currentRoute) return;
      if (MENU_PROTECTED_SCREENS.has(currentRoute.name)) {
        navigationRef.reset({
          index: 0,
          routes: [
            {
              name: 'Login',
              params: {
                redirectTo: currentRoute.name,
                redirectParams: currentRoute.params,
              },
            },
          ],
        });
      }
    }
  };

  useEffect(() => {
    enforceAuth();
  }, [isLoggedIn, isAuthLoading]);

  const stackScreens = [
    { name: 'Home', component: HomeScreen },
    // ✅ Home ke "View More" (ads) / "See All" (news) par khulne wale alag pages — public, login zaroori nahi
    { name: 'AllAds', component: AllAdsScreen },
    { name: 'AllNews', component: AllNewsScreen },
    { name: 'About', component: AboutScreen },
    { name: 'Contact', component: ContactScreen },
    { name: 'WhatIsRTI', component: WhatIsRTIScreen },
    { name: 'ImportantLaws', component: ImportantLawsScreen },
    { name: 'NewsDetails', component: NewsDetailsScreen },
    { name: 'Feed', component: FeedScreen },
    { name: 'Login', component: LoginScreen },
    { name: 'Register', component: RegisterScreen },
    { name: 'StateSelect', component: StateSelectScreen },
    { name: 'DistrictSelect', component: DistrictSelectScreen },
       { name: 'TalukaSelect', component: TalukaSelectScreen },
    { name: 'VillageSelect', component: VillageSelectScreen },
    { name: 'ForgotPassword', component: ForgotPasswordScreen },
    { name: 'ResetPassword', component: ResetPasswordScreen },
    // { name: 'Dashboard', component: DashboardScreen },
    { name: 'Profile', component: ProfileScreen },
    { name: 'My Network', component: MyNetworkScreen },
    { name: 'Wallet', component: WalletScreen },
    { name: 'Withdraw', component: WithdrawScreen },
    { name: 'Subscription Plans', component: SubscriptionPlansScreen },
    { name: 'SubscriptionPlanDetails', component: SubscriptionPlanDetailsScreen },
    { name: 'My News', component: NewsFeedScreen },
    { name: 'News Feed', component: NewsFeedScreen },
    { name: 'Add News', component: AddNewsScreen },
    { name: 'e-Paper', component: EPaperScreen },
    { name: 'Live Streaming', component: LiveStreamingScreen },
    { name: 'Start Live', component: LiveBroadcastScreen },
    { name: 'Certification', component: CertificationScreen },
    { name: 'MyAttempts', component: MyAttemptsScreen },
    { name: 'My Subscriptions', component: MySubscriptionsScreen },
    { name: 'Notifications', component: NotificationsScreen },
    { name: 'Settings', component: SettingsScreen },
    { name: 'PaymentHistory', component: PaymentHistoryScreen },
    { name: 'BlockedUsersScreen', component: BlockedUsersScreen },
    { name: 'My Ads Subscription', component: MyAdSubscriptionScreen },
    { name: 'My Ecom Subscription', component: MyEcomSubscriptionScreen },
    { name: 'My Quiz Subscription', component: MyQuizSubscriptionScreen },
    { name: 'ViewMember', component: ViewMemberScreen },
    { name: 'EditMember', component: EditMemberScreen },
    { name: 'UserProfile', component: UserPublicProfileScreen },
    { name: 'UserPublicProfile', component: UserPublicProfileScreen },
    { name: 'VerifyMember', component: VerifyMemberScreen },
    { name: 'Payment', component: PaymentScreen },
    { name: 'AttemptQuiz', component: AttemptQuizScreen },
    { name: 'QuizResult', component: QuizResultScreen },
    { name: 'CertificatePreview', component: CertificatePreviewScreen },
    { name: 'QuickMenu', component: QuickMenuScreen },
    { name: 'Refer', component: ReferScreen },
    { name: 'ChangeLocation', component: ChangeLocationScreen },
    { name: 'Advertise', component: AdvertiseScreen },
    { name: 'ChoosePlan', component: ChoosePlanScreen },
    { name: 'PurchaseBlueTick', component: PurchaseBlueTickScreen },
    { name: 'CommerceAdsCenter', component: CommerceAdsCenterScreen },
    { name: 'Ecome', component: EcomeScreen },
    { name: 'Sell', component: SellScreen },
    { name: 'FarmingBuy', component: FarmingBuyScreen },
    { name: 'AdPlans', component: AdPlansScreen },
    { name: 'MyAds', component: MyAdsScreen },
    { name: 'SellerEnquiryDashboard', component: SellerEnquiryDashboardScreen },
    { name: 'MyEnquiries', component: MyEnquiriesScreen },
    { name: 'MyListings', component: MyListingsScreen },
    { name: 'SellerReports', component: SellerReportsScreen },
    { name: 'NewspaperPage', component: NewspaperPage },
    { name: 'NewspaperList', component: NewspaperList },
    // ❌ REMOVED: { name: 'Preview', component: PreviewScreen } (PreviewScreen file exist nahi karti)
    { name: 'QuizSubscription', component: QuizSubscriptionScreen },
    { name: 'EcomSubscription', component: EcomSubscriptionScreen },
    { name: 'LegalPolicy', component: LegalPolicyScreen },
    { name: 'AdLeadResponse', component: AdLeadResponseScreen },
    { name: 'IdCardVerify', component: IdCardVerifyScreen },
    { name: 'QrScanner', component: QrScannerScreen },
    { name: 'ChatList', component: ChatListScreen },
    { name: 'ChatConversation', component: ChatConversationScreen },
    { name: 'GroupInfo', component: GroupInfoScreen },
    { name: 'Otp', component: OtpScreen },
    { name: 'InfoPage', component: InfoPageScreen },
  ];

  useEffect(() => {
    // Navigation state ab kahin save nahi hoti (route params me email/otp jaisa data
    // hota tha). Jin browsers me purani state pehle se save hai unse ek baar hata do.
    // Kuch hafton baad ye cleanup hataya ja sakta hai.
    try {
      if (Platform.OS === 'web') window.localStorage.removeItem(NAVIGATION_STATE_KEY);
    } catch {}
    setIsNavStateReady(true);
  }, []);

  // Android back: previous screen par return karo; root par user confirmation
  // ke bina app close nahi hogi.
  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (navigationRef.isReady() && navigationRef.canGoBack()) {
        navigationRef.goBack();
        return true;
      }
      if (exitDialogVisibleRef.current) return true;
      exitDialogVisibleRef.current = true;
      Alert.alert(
        'Exit app?',
        'Do you want to exit app?',
        [
          { text: 'Cancel', style: 'cancel', onPress: () => { exitDialogVisibleRef.current = false; } },
          { text: 'Yes', style: 'destructive', onPress: () => BackHandler.exitApp() },
        ],
        { cancelable: true, onDismiss: () => { exitDialogVisibleRef.current = false; } }
      );
      return true;
    });
    return () => subscription.remove();
  }, []);

  if (!isNavStateReady || isAuthLoading) {
    return null;
  }

  return (
    <NavigationContainer
      ref={navigationRef}
      // Native navigation surfaces bhi dark theme follow karein. Web ka
      // existing light/dark behavior same condition ke through preserve hai.
      theme={isDark ? DarkTheme : DefaultTheme}
      linking={linkingConfig}
      documentTitle={webDocumentTitle}
      onReady={enforceAuth}
      onStateChange={enforceAuth}
    >
      <Stack.Navigator
        initialRouteName="Home"
        screenOptions={{
          headerShown: false,
          // Native pages ke transparent/root areas bhi theme background follow karein.
          ...(Platform.OS !== 'web' ? { contentStyle: { backgroundColor: isDark ? '#0f172a' : '#f8fafc' } } : {}),
        }}
        screenLayout={Platform.OS === 'web' ? webScreenLayout : undefined}
      >
        {stackScreens.map(({ name, component }) => (
          <Stack.Screen key={name} name={name} component={component} />
        ))}
      </Stack.Navigator>
    </NavigationContainer>
  );
}
