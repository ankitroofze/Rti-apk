// components/ModuleAndroidHeader.js
// ═══════════════════════════════════════════════════════════════════════════
//  SIRF ANDROID ka module header (Wallet, Withdraw, News Feed, Network ...).
//  Web aur iOS ka header yahan se alag hai — unme koi change nahi.
//
//  Android header ka design badalna ho to SIRF is file me badlo.
//    • Header ki height  -> ANDROID_HEADER_CONTENT_HEIGHT
//    • Red image ka mode -> IMAGE_RESIZE_MODE ('stretch' = poori image dikhegi,
//                           'cover' = crop hogi)
// ═══════════════════════════════════════════════════════════════════════════
import React from 'react';
import { Image, Platform, StatusBar,  TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { Text } from './LocalizedText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { smartGoBack } from '../utils/smartBack';

const RED_IMAGE = require('../assets/images/profile-red.png');

// Status bar ke neeche header ki compact height (52px web, 54px mobile)
const ANDROID_HEADER_CONTENT_HEIGHT = Platform.OS === 'web' ? 52 : 54;

// 'stretch' => poori red image header me fit (kam crop). 'cover' => purane jaisa.
const IMAGE_RESIZE_MODE = 'stretch';

export default function ModuleAndroidHeader({
  title,
  subtitle,
  navigation,
  onBack,
  showBack = true,
  rightExtra = null,
  bgImage,
}) {
  const insets = useSafeAreaInsets();
  const { width: screenW } = useWindowDimensions();
  const isWeb = Platform.OS === 'web';
  const safeTop = isWeb ? 0 : (insets.top || StatusBar.currentHeight || 0);
  const totalH = safeTop + ANDROID_HEADER_CONTENT_HEIGHT;

  const handleBack = () => {
    if (onBack) return onBack();
    // history na ho to goBack() kuch nahi karta — fallback Home
    smartGoBack(navigation, 'Home');
  };

  return (
    <>
      <StatusBar barStyle="light-content" backgroundColor="transparent" translucent />
      <View
        style={{
          width: '100%',
          alignSelf: 'stretch',
          overflow: 'hidden',
          backgroundColor: '#b91c1c',
          height: totalH,
          paddingTop: safeTop,
          paddingHorizontal: 14,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexShrink: 0,
        }}
      >
        {/* Red image — poore header ke peeche */}
        <Image
          source={bgImage || RED_IMAGE}
          resizeMode={IMAGE_RESIZE_MODE}
          resizeMethod="scale"
          fadeDuration={0}
          style={[S.bgImg, { width: screenW, height: totalH }]}
          pointerEvents="none"
        />

        <View style={S.left}>
          {showBack ? (
            <TouchableOpacity onPress={handleBack} style={S.backBtn} activeOpacity={0.7}>
              <Feather name="arrow-left" size={22} color="#ffffff" />
            </TouchableOpacity>
          ) : null}
        </View>

        <View style={S.titleWrap}>
          <Text style={S.title} numberOfLines={1}>{title}</Text>
          {subtitle ? <Text style={S.subtitle} numberOfLines={1}>{subtitle}</Text> : null}
        </View>

        <View style={S.right}>{rightExtra}</View>
      </View>
    </>
  );
}

const S = {
  bgImg: { position: 'absolute', top: 0, left: 0 },
  left: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', width: 36, height: 36 },
  right: { flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 36, justifyContent: 'flex-end' },
  backBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  titleWrap: { flex: 1, alignItems: 'flex-start', justifyContent: 'center', marginLeft: 8 },
  title: { fontSize: 17, fontWeight: '700', lineHeight: 21, color: '#ffffff', fontFamily: 'Roboto' },
  subtitle: { fontSize: 11.5, lineHeight: 15, color: 'rgba(255,255,255,0.92)', marginTop: 1, fontFamily: 'Roboto' },
};