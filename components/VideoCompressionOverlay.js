import React from 'react';
import { ActivityIndicator, Modal, StyleSheet,  View } from 'react-native';
import { Text } from './LocalizedText';

// Compression native aur browser dono me time le sakti hai. Is overlay se user
// ko clear feedback milta hai aur duplicate taps/upload avoid hote hain.
export default function VideoCompressionOverlay({ visible, progress = 0, errorMessage = '' }) {
  const failed = Boolean(errorMessage);
  const safeProgress = Math.max(0, Math.min(100, Math.round(Number(progress) || 0)));
  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent>
      <View style={styles.backdrop} pointerEvents="auto">
        <View style={styles.card}>
          {failed ? <Text style={styles.failIcon}>!</Text> : <ActivityIndicator size="large" color="#f97316" />}
          <Text style={styles.title}>{failed ? 'Video upload failed' : `Uploading video: ${safeProgress}%`}</Text>
          {failed ? (
            <Text style={styles.errorText}>{errorMessage}</Text>
          ) : (
            <>
              <View style={styles.track}><View style={[styles.fill, { width: `${safeProgress}%` }]} /></View>
              <Text style={styles.subtitle}>{safeProgress >= 96 ? 'Finalizing upload…' : `${safeProgress}% uploaded • ${100 - safeProgress}% remaining`}</Text>
            </>
          )}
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
  track: { width: '100%', height: 8, borderRadius: 99, backgroundColor: '#334155', marginTop: 16, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 99, backgroundColor: '#f97316' },
  failIcon: { width: 42, height: 42, borderRadius: 21, backgroundColor: '#ef4444', color: '#fff', fontSize: 28, fontWeight: '900', textAlign: 'center', lineHeight: 42 },
  errorText: { color: '#fecaca', fontSize: 13, lineHeight: 19, marginTop: 9, textAlign: 'center' },
});
