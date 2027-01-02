// components/MediaBrandOverlay.js
// News feed ke media frame (photo / video) ke upar:
//  • MediaLogo   -> top-left corner me header wala logo
//  • MediaTicker -> bottom me "RTI INDIA NEWS" horizontal auto-scroll (breaking news jaisa)
import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Image, Platform, StyleSheet,  View } from 'react-native';
import { Text } from './LocalizedText';

export const MEDIA_TICKER_HEIGHT = 30;

export function MediaLogo({ size = 56 }) {
  return (
    <View
      pointerEvents="none"
      style={[st.logoWrap, { width: size, height: size, borderRadius: size / 2 }]}
    >
      <Image
        source={require('../assets/images/certificate_logo.jpg')}
        style={{ width: size - 4, height: size - 4, borderRadius: (size - 4) / 2 }}
        resizeMode="contain"
        fadeDuration={0}
      />
    </View>
  );
}

export function MediaWatermark({ username = 'RTI Voice', location = 'RTI INDIA NEWS', bottom = 8 }) {
  const cleanName = String(username || '').trim().replace(/^@+/, '');
  const cleanLocation = String(location || '').trim();
  if (!cleanName && !cleanLocation) return null;
  return (
    <View pointerEvents="none" style={[st.watermark, { bottom }]}>
      {cleanName ? <Text numberOfLines={1} style={st.watermarkName}>@{cleanName}</Text> : null}
      {cleanLocation ? <Text numberOfLines={1} style={st.watermarkLocation}>{cleanLocation}</Text> : null}
    </View>
  );
}

export function MediaTicker({ text = 'RTI INDIA NEWS', speed = 50 }) {
  const [segW, setSegW] = useState(0);
  const x = useRef(new Animated.Value(0)).current;
  // ek segment ki width frame se badi rakhne ke liye text kai baar repeat
  const segment = `${Array(8).fill(text).join('    •    ')}    •    `;

  useEffect(() => {
    if (!segW) return undefined;
    x.setValue(0);
    const loop = Animated.loop(
      Animated.timing(x, {
        toValue: -segW,
        duration: Math.max(1000, (segW / speed) * 1000),
        easing: Easing.linear,
        useNativeDriver: Platform.OS !== 'web',
      })
    );
    loop.start();
    return () => loop.stop();
  }, [segW, speed, x]);

  return (
    <View pointerEvents="none" style={st.tickerBar}>
      <Animated.View style={[st.tickerRow, { transform: [{ translateX: x }] }]}>
        <Text
          numberOfLines={1}
          style={st.tickerText}
          onLayout={(e) => {
            const w = Math.round(e.nativeEvent.layout.width);
            if (w && w !== segW) setSegW(w);
          }}
        >
          {segment}
        </Text>
        <Text numberOfLines={1} style={st.tickerText}>{segment}</Text>
      </Animated.View>
    </View>
  );
}

const st = StyleSheet.create({
  logoWrap: {
    position: 'absolute',
    top: 8,
    left: 8,
    // RTI logo ka white circular badge branding ka fixed part hai; dark mode me bhi white rahe.
    backgroundColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(0,0,0,0.12)',
    zIndex: 5,
    elevation: 5,
  },
  watermark: {
    position: 'absolute',
    right: 8,
    maxWidth: '62%',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 7,
    backgroundColor: 'rgba(0,0,0,0.68)',
    zIndex: 6,
    elevation: 6,
  },
  watermarkName: { color: '#fff', fontSize: 12, fontWeight: '800' },
  watermarkLocation: { color: '#e5e7eb', fontSize: 10, marginTop: 2 },
  tickerBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: MEDIA_TICKER_HEIGHT,
    backgroundColor: 'rgba(75,85,99,0.62)', // halka transparent grey
    overflow: 'hidden',
    justifyContent: 'center',
    zIndex: 4,
    elevation: 4,
  },
  tickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    width: 6000, // text ko parent width me wrap/shrink hone se rokta hai
  },
  tickerText: {
    flexShrink: 0,
    color: '#ffffff',
    fontSize: 12,
    letterSpacing: 0.8,
    // ✅ Roboto: web par CSS font, Android/iOS par expo-google-fonts ka loaded Roboto
    // (native par custom font ke saath fontWeight mat do — Android par font toot jaata hai)
    ...(Platform.OS === 'web'
      ? { fontFamily: "'Roboto', sans-serif", fontWeight: '700', whiteSpace: 'nowrap' }
      : { fontFamily: 'Roboto_700Bold' }),
  },
});
