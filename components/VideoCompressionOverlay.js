import React from 'react';
import { ActivityIndicator, Modal, StyleSheet, Text, View } from 'react-native';

// Compression native aur browser dono me time le sakti hai. Is overlay se user
// ko clear feedback milta hai aur duplicate taps/upload avoid hote hain.
export default function VideoCompressionOverlay({ visible }) {
  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent>
      <View style={styles.backdrop} pointerEvents="auto">
        <View style={styles.card}>
          <ActivityIndicator size="large" color="#f97316" />
          <Text style={styles.title}>Compressing video…</Text>
          <Text style={styles.subtitle}>Please wait. Your video is being prepared for upload.</Text>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(2, 6, 23, 0.66)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  card: { width: '100%', maxWidth: 320, borderRadius: 18, backgroundColor: '#17233a', borderWidth: 1, borderColor: '#334155', paddingHorizontal: 24, paddingVertical: 26, alignItems: 'center' },
  title: { color: '#ffffff', fontSize: 17, fontWeight: '800', marginTop: 14, textAlign: 'center' },
  subtitle: { color: '#cbd5e1', fontSize: 13, lineHeight: 19, marginTop: 7, textAlign: 'center' },
});
