import { AuthAPI } from './ClientAPI/AuthApi';
import React, { useState, useEffect, useRef } from 'react';
import { View,   TouchableOpacity, ScrollView, Modal, FlatList, Image, StyleSheet, useWindowDimensions } from 'react-native';
import { Text, TextInput } from '../components/LocalizedText';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useFonts, Roboto_400Regular, Roboto_500Medium, Roboto_700Bold } from '@expo-google-fonts/roboto';
import { UserStore } from '../store/UserStore';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../components/ui/ToastProvider';
import { getTalukas } from '../pages/locationData';
import styles from '../styles/RegisterStyles';
import webStyles from '../styles/LocationWebStyles';
import BackTitleRow from '../components/BackTitleRow';
import LocationDropdownModal from '../components/LocationDropdownModal';

function DropdownModal(props) {
  return <LocationDropdownModal placeholder="Search taluka..." emptyText="No taluka found" {...props} />;
}

export default function TalukaSelectScreen({ navigation, route }) {
  useFonts({ Roboto_400Regular, Roboto_500Medium, Roboto_700Bold });
  const { width } = useWindowDimensions();
  const showImagePanel = width >= 900;
  const { login } = useAuth();
  const { showPopup } = useToast();
    const { selectedState, selectedDistrict, fromPremium, needsCreateUser, needsLogin } = route.params || {};

  const [taluka, setTaluka] = useState('');
  const [talukaModal, setTalukaModal] = useState(false);
  const allowLeaveRef = useRef(false);
  const registrationJustCompleted = !fromPremium;

  const handleClose = () => {
    allowLeaveRef.current = true;
    navigation.replace('DistrictSelect', { selectedState, fromPremium, needsCreateUser, preselectedDistrict: selectedDistrict });
  };

  const talukaList = selectedDistrict ? getTalukas(selectedState, selectedDistrict) : [];

  const goToHome = (userName, shouldLogin = false) => {
    // ✅ Register complete -> seedha Home. reset() se Register/State/District/Taluka/Village
    // stack saaf ho jaata hai, isliye back dabane par wapas register screen nahi aati.
    allowLeaveRef.current = true;
    const params = { fromRegistration: true, registrationJustCompleted, userName: userName || 'User' };
    try {
      navigation.reset({ index: 0, routes: [{ name: 'Home', params }] });
    } catch (e) {
      try { navigation.replace('Home', params); } catch (_) { /* ignore */ }
    }
    // ✅ login() sabse LAST me, navigation ke baad — pehle login() chalane se navigator re-render hota tha
    // aur Home par jaate waqt app band ho jaata tha.
    if (shouldLogin) {
      setTimeout(() => { try { login(); } catch (_) { /* ignore */ } }, 350);
    }
  };

  const goToVillageSelect = (talukaValue) => {
    navigation.replace('VillageSelect', {
      selectedState,
      selectedDistrict,
      selectedTaluka: talukaValue,
      fromPremium,
      needsCreateUser: false,
      needsLogin: !!needsCreateUser || !!needsLogin, // login() Village ke end me hoga
    });
  };

  // Registration (verified email OTP ke saath) Register screen par hi server par ho chuki hoti hai.
  // Yahan sirf location server par update hoti hai.
  const syncRegistrationLocation = async (talukaValue = '') => {
    try {
      const stateResult = await AuthAPI.updateState({
        state: selectedState,
        district: selectedDistrict,
        taluka: talukaValue,
      });
      if (!stateResult.ok) console.warn('[TalukaSelect] State API failed:', stateResult.message);
    } catch (error) {
      console.warn('[TalukaSelect] API sync failed:', error);
    }
  };


  const handleComplete = async () => {
    if (!taluka.trim()) { showPopup('Please select or enter your taluka', 'error'); return; }
    const talukaValue = taluka.trim();

    if (needsCreateUser) {
      // ✅ Account abhi save NAHI hoga — Village step poora hone par hi (Complete / Skip) hoga.
      allowLeaveRef.current = true;
      navigation.replace('VillageSelect', { selectedState, selectedDistrict, selectedTaluka: talukaValue, fromPremium, needsCreateUser: true, needsLogin: true });
      return;
    }


    const user = await UserStore.getCurrentUser();
    if (!user) { navigation.replace('Login'); return; }

    const result = await UserStore.completeLocationSetup(user.email, selectedState, selectedDistrict, talukaValue);
    if (!result) { showPopup('Failed to save location. Please try again.', 'error'); return; }
    AuthAPI.updateState({ state: selectedState, district: selectedDistrict, taluka: talukaValue }).catch(() => {});
    goToVillageSelect(talukaValue);
  };

  const handleSkip = async () => {
    if (needsCreateUser) {
      const commit = await UserStore.commitPendingRegistration();
      if (!commit.ok) {
        showPopup(commit.message || 'Registration failed. Please try again.', 'error');
        if (!commit.isNetwork) { try { navigation.navigate('Register', commit.otpError ? { otpExpired: true } : undefined); } catch (_) { /* ignore */ } }
        return;
      }
      const pending = commit.pending;

      const created = await UserStore.saveUser({
        name: pending.name, mobile: pending.mobile, email: pending.email,
        referral_code_used: pending.referral_code_used || null,
        password: pending.password, state: selectedState,
        district: selectedDistrict, taluka: '',
        profile_image: pending.profile_image || '', bio: pending.bio || '',
      });
      if (created && !created.ok) {
        // Account server par ban chuka hai (Register screen par) — sirf local copy save nahi hui.
        // Login karte hi profile server se sync ho jaati hai.
        await UserStore.clearPendingRegistration();
        allowLeaveRef.current = true;
        showPopup('Your account has been created. Please sign in to continue.', 'success');
        navigation.replace('Login');
        return;
      }

      await UserStore.setCurrentUser(pending.email);
      try {
        await UserStore.completeLocationSetup(pending.email, selectedState, selectedDistrict, '');
        await UserStore.clearPendingRegistration();
      } catch (e) { console.warn('[register] local setup failed:', e?.message || e); }
      syncRegistrationLocation('');
      goToHome(pending.name, true);
      return;
    }

    const user = await UserStore.getCurrentUser();
    if (!user) { navigation.replace('Login'); return; }
    await UserStore.completeLocationSetup(user.email, selectedState, selectedDistrict, '');
    goToHome(user.name, !!needsLogin);
  };

  return (
    <View style={webStyles.page}>
      {showImagePanel && (
        <View style={webStyles.imagePanel}>
          <Image source={require('../assets/images/login.png')} resizeMode="cover" style={webStyles.imagePanelPicture} />
        </View>
      )}

      <View style={webStyles.formPanel}>
        <ScrollView contentContainerStyle={webStyles.formPanelScroll} showsVerticalScrollIndicator={false}>
          <View style={webStyles.formInner}>
            <Image
              source={require('../assets/images/certificate_logo.jpg')}
              resizeMode="contain"
              style={webStyles.brandLogo}
              accessibilityLabel="RTI News logo"
            />

            <BackTitleRow onBack={handleClose} titleHeight={32}>
              <Text style={[styles.welcomeBack, webStyles.welcomeBack]}>Setup Location</Text>
              <Text style={[styles.formTitle, webStyles.formTitle]}>Select Your Taluka</Text>
            </BackTitleRow>
            {(selectedState || selectedDistrict) && (
              <Text style={webStyles.locationInfo}>{[selectedState, selectedDistrict].filter(Boolean).join(' › ')}</Text>
            )}

            {talukaList.length > 0 ? (
              <>
                <View style={[styles.inputGroup, { marginTop: 20 }]}>
                  <Text style={[styles.inputLabel, webStyles.darkLabel]}>Taluka <Text style={styles.required}>*</Text></Text>
                  <TouchableOpacity style={styles.inputWrap} onPress={() => setTalukaModal(true)} activeOpacity={0.8}>
                    <Ionicons name="map-outline" size={16} color="#888" />
                    <Text style={[styles.input, !taluka && { color: '#9ca3af' }]}>{taluka || 'Select your taluka'}</Text>
                    <Ionicons name="chevron-down-outline" size={16} color="#888" />
                  </TouchableOpacity>
                </View>

                <TouchableOpacity style={[webStyles.submitBtnWrap, !taluka && styles.submitBtnDisabled]} onPress={handleComplete} disabled={!taluka}>
                  <LinearGradient colors={['#B91C1C', '#DC2626']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={webStyles.submitBtn}>
                    <Text style={[styles.submitBtnText, { color: '#ffffff' }]}>Complete Setup</Text>
                    <Ionicons name="checkmark" size={18} color="#ffffff" />
                  </LinearGradient>
                </TouchableOpacity>
              </>
            ) : (
              <>
                <View style={[styles.inputGroup, { marginTop: 20 }]}>
                  <Text style={[styles.inputLabel, webStyles.darkLabel]}>Taluka <Text style={styles.required}>*</Text></Text>
                  <View style={styles.inputWrap}>
                    <Ionicons name="map-outline" size={16} color="#888" />
                    <TextInput onSubmitEditing={handleComplete} style={styles.input} placeholder="Enter your taluka" placeholderTextColor="#9ca3af" value={taluka} onChangeText={setTaluka} />
                  </View>
                </View>

                <TouchableOpacity style={[webStyles.submitBtnWrap, !taluka.trim() && styles.submitBtnDisabled]} onPress={handleComplete} disabled={!taluka.trim()}>
                  <LinearGradient colors={['#B91C1C', '#DC2626']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={webStyles.submitBtn}>
                    <Text style={[styles.submitBtnText, { color: '#ffffff' }]}>Complete Setup</Text>
                    <Ionicons name="checkmark" size={18} color="#ffffff" />
                  </LinearGradient>
                </TouchableOpacity>
              </>
            )}

            <TouchableOpacity style={webStyles.skipBtn} onPress={handleSkip} activeOpacity={0.75}>
              <Text style={webStyles.skipBtnText}>Skip for now</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </View>

      {talukaList.length > 0 && (
        <DropdownModal visible={talukaModal} title="Select Taluka" items={talukaList} selected={taluka} onSelect={setTaluka} onClose={() => setTalukaModal(false)} />
      )}
    </View>
  );
}