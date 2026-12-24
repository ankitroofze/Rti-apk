// screens/QuizSubscriptionScreen.js
// ─────────────────────────────────────────────────────────
// Unified Quiz Subscription screen:
//   - Upar: Active subscription card (agar active ho)
//   - Niche: "Our Plans" grid with direct checkout
// ─────────────────────────────────────────────────────────
import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { useToast } from '../components/ui/ToastProvider';
import { UserStore } from '../store/UserStore';
import { openRazorpayCheckout } from '../utils/razorpayCheckout';
import SubscriptionPlanPurchase from '../components/SubscriptionPlanPurchase';
import { useQuickMenuRedirect } from '../utils/useQuickMenuRedirect';
import { getCardTheme, getNativeThemeImage } from '../constants/subscriptionThemes';

const FEATURES = [
  'All certification quizzes unlocked',
  'Instant result access',
  'Progress tracking',
];

// Static fallback (backend response na aane tak) — quizCount = is plan me kitne quiz
// attempts milte hain. Ek baar quizCount khatam ho jaaye to expiry baaki hone ke bawajood
// dobara subscription lena padega (see UserStore.hasActiveQuizSubscription).
// Backend/static plan shape -> shared UI ka common plan shape
const toUiPlan = (plan) => ({
  id: plan.id,
  name: plan.label,
  duration: `${plan.duration} ${plan.unit}`,
  price: plan.price,
  originalPrice: null,
  popular: plan.tag === 'Popular' || plan.tag === 'Best Value',
  features: [
    plan.quizCount ? `${plan.quizCount} quiz attempts included` : null,
    ...FEATURES,
  ].filter(Boolean),
});

export default function QuizSubscriptionScreen({ navigation, route, redirectScreenName = 'QuizSubscription' }) {
  // Desktop web par ye page kabhi bina sidebar ke na khule (quizItem wagairah params bhi saath jaate hain)
  const redirectingToSidebar = useQuickMenuRedirect(navigation, redirectScreenName, route?.params);
  const { showPopup } = useToast();

  const quizItem   = route?.params?.quizItem ?? null;
  const subject    = route?.params?.subject ?? null;
  const difficulty = route?.params?.difficulty ?? null;

  const [plans, setPlans]               = useState([]);
  const [selectedPlanId, setSelectedPlanId] = useState(null);
  const [loading, setLoading]           = useState(false);
  const [plansLoading, setPlansLoading] = useState(true);
  const [processingPlanId, setProcessingPlanId] = useState(null);
  const purchaseInFlight = useRef(false);

  // Active quiz subscription state
  const [userSub, setUserSub]           = useState(null);
  const [isSubActive, setIsSubActive]   = useState(false);
  const [subLoading, setSubLoading]     = useState(true);
  const [remainingCount, setRemainingCount] = useState(null); // null = no existing / unlimited-legacy sub

  const loadPlans = useCallback(async () => {
    setPlansLoading(true);
    const backendPlans = await UserStore.getQuizSubscriptionPlans();
    setPlans(backendPlans);
    setSelectedPlanId((currentId) => (
      backendPlans.some((plan) => plan.id === currentId) ? currentId : (backendPlans[0]?.id ?? null)
    ));
    setPlansLoading(false);
    return backendPlans;
  }, []);

  useEffect(() => {
    loadPlans().catch(() => {
      setPlans([]);
      setSelectedPlanId(null);
      setPlansLoading(false);
    });
  }, [loadPlans]);

  // Active subscription details fetch karo
  const loadUserSub = useCallback(async () => {
    try {
      const user = await UserStore.getCurrentUserSynced();
      if (!user) {
        setUserSub(null);
        setIsSubActive(false);
        setRemainingCount(null);
        return;
      }
      const activeState = UserStore.hasActiveQuizSubscription(user);
      const remaining = UserStore.getQuizSubscriptionRemainingCount(user);
      setIsSubActive(Boolean(activeState));
      setRemainingCount(remaining);
      setUserSub(user.quiz_subscription_plan || null);
    } catch (_) {}
    finally {
      setSubLoading(false);
    }
  }, []);

  useEffect(() => {
    loadUserSub();
  }, [loadUserSub]);

  const doSubscribe = useCallback(async (plan) => {
    if (purchaseInFlight.current || plan?.id === undefined || plan?.id === null) return;
    const currentPlan = plans.find((item) => item.id === plan.id);
    if (!currentPlan) {
      showPopup('This plan is no longer available. Please refresh and try again.', 'error');
      await loadPlans();
      return;
    }
    purchaseInFlight.current = true;
    setProcessingPlanId(currentPlan.id);
    setLoading(true);
    try {
      const orderRes = await UserStore.createQuizSubscriptionOrder({ planId: currentPlan.id });
      if (!orderRes?.ok) {
        if (orderRes.status === 422 && orderRes.code === 'quiz_plan_unavailable') {
          await loadPlans();
          showPopup('This plan is no longer available. Please refresh and try again.', 'error');
        } else if (orderRes.status === 401 || orderRes.isAuth) {
          showPopup('Your session has expired. Please login again.', 'error');
        } else if (orderRes.status === 502) {
          showPopup('Razorpay order creation failed. Please try again.', 'error');
        } else {
          showPopup('Unable to start payment. Please try again.', 'error');
        }
        return;
      }

      const razorpay = orderRes.razorpay;
      if (!razorpay?.key || !razorpay?.order_id || razorpay?.amount == null || !razorpay?.currency) {
        showPopup('Razorpay order creation failed. Please try again.', 'error');
        return;
      }

      await openRazorpayCheckout(razorpay, 'quiz', {
        onVerified: async (response) => {
          const verifyRes = await UserStore.verifyQuizPayment({
            razorpay_order_id: response.razorpay_order_id,
            razorpay_payment_id: response.razorpay_payment_id,
            razorpay_signature: response.razorpay_signature,
            plan: currentPlan,
          });

          if (!verifyRes?.ok) {
            showPopup(verifyRes?.isAuth ? 'Your session has expired. Please login again.' : 'Payment verification failed.', 'error');
            return;
          }

          showPopup('Quiz Subscription activated! You can now attempt all quizzes.', 'success');
          // Refresh both server-backed plans and the user's subscription state.
          await loadPlans();
          await loadUserSub();
          if (quizItem) {
            navigation.replace('AttemptQuiz', { quiz: quizItem, subject, difficulty });
          } else {
            navigation.goBack();
          }
        },
        onVerifyError: async () => {
          showPopup('Payment received but verification is pending. Please check My Subscriptions or contact support.', 'error');
        },
        onFailed: async (errorInfo) => {
          await UserStore.markPaymentFailed(
            errorInfo.razorpay_order_id,
            errorInfo.error_code,
            errorInfo.error_description,
            'quiz'
          );
          showPopup(errorInfo.cancelled ? 'Payment cancelled. Please try again.' : 'Payment failed. Please try again.', 'error');
        },
      });
    } catch {
      showPopup('Unable to start payment. Please try again.', 'error');
    } finally {
      purchaseInFlight.current = false;
      setProcessingPlanId(null);
      setLoading(false);
    }
  }, [plans, navigation, quizItem, subject, difficulty, showPopup, loadUserSub, loadPlans]);

  const handlePay = useCallback((uiPlan) => {
    const plan = plans.find((p) => p.id === uiPlan.id);
    if (!plan) return;
    showPopup(
      `Do you want to subscribe to ${plan.label} Quiz Subscription for ₹${plan.price}?`,
      'info',
      {
        primaryLabel: 'Subscribe',
        secondaryLabel: 'Cancel',
        onPrimaryPress: () => doSubscribe(plan),
      }
    );
  }, [plans, doSubscribe, showPopup]);

  const statusCard = useMemo(() => {
    if (subLoading) return null;
    if (isSubActive) {
      return {
        isActive: true,
        activeLabel: 'Currently Active Plans',
        planName: userSub?.plan_name || 'Subscription Plan',
        price: userSub?.price,
        purchasedAt: userSub?.purchased_at,
        expiresAt: userSub?.expires_at,
        countLabel: remainingCount === null
          ? 'Unlimited attempts till expiry'
          : `${remainingCount} quiz attempt${remainingCount === 1 ? '' : 's'} remaining`,
        themeImage: getNativeThemeImage(getCardTheme(4)),
        textColor: '#ffffff',
      };
    }
    if (userSub && !isSubActive) {
      return {
        isActive: false,
        planName: userSub?.plan_name || 'Subscription Plan',
        price: userSub?.price,
        purchasedAt: userSub?.purchased_at,
        expiresAt: userSub?.expires_at,
        countLabel: remainingCount === 0
          ? 'Quiz attempts used up — renew or buy a new plan.'
          : 'Expired — buy a new plan to continue.',
      };
    }
    return null;
  }, [subLoading, isSubActive, userSub, remainingCount]);

  if (redirectingToSidebar) return null;

  const heroTitle = isSubActive ? 'My Quiz Subscription' : 'Choose Your Quiz Plan';
  const heroSubtitle = isSubActive
    ? 'Status of your Certification quiz plan and available renewal options.'
    : 'A subscription is required to attempt quizzes. Each plan gives you a fixed number of attempts.';

  return (
    <SubscriptionPlanPurchase
      navigation={navigation}
      headerTitle="Quiz Subscription"
      heroTitle={heroTitle}
      heroSubtitle={heroSubtitle}
      loading={plansLoading}
      plans={plans.map(toUiPlan)}
      selectedPlanId={selectedPlanId}
      activePlanLabel="Currently Active Plans"
      activePlanId={isSubActive ? plans.find((p) => userSub?.plan_id != null && String(p.id) === String(userSub.plan_id))?.id : undefined}
      onSelectPlan={(plan) => setSelectedPlanId(plan.id)}
      statusCard={statusCard}
      onPay={loading ? undefined : handlePay}
      payLabel="Pay Now"
      processingPlanId={loading ? processingPlanId : null}
    />
  );
}
