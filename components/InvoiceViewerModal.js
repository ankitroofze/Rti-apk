// components/InvoiceViewerModal.js
// Invoice / receipt ko download kiye bina app ke andar dekhne ke liye popup viewer (web + Android + iOS).
//   - Native : react-native-webview me HTML (same HTML jo PDF banata hai => jo dikhta hai wahi download hota hai)
//   - Web    : iframe srcDoc
// Header me Close + Download; neeche bhi Download button.
import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Modal, Platform, StyleSheet,  TouchableOpacity, View } from 'react-native';
import { Text } from './LocalizedText';
import { Feather } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../contexts/ThemeContext';

// WebView sirf native par (web par react-native-webview kaam nahi karta)
const NativeWebView = Platform.OS === 'web' ? null : require('react-native-webview').WebView;

export default function InvoiceViewerModal({ visible, html, title = 'Invoice', onClose, onDownload, downloading = false, onEmail, emailing = false }) {
  const insets = useSafeAreaInsets();
  const { isDark, theme } = useTheme();
  const nativeDark = Platform.OS !== 'web' && isDark;
  const [loading, setLoading] = useState(true);
  const source = useMemo(() => ({ html: html || '' }), [html]);

  return (
    <Modal visible={!!visible} animationType="slide" onRequestClose={onClose} transparent={false}>
      <View style={[st.root, { paddingTop: Platform.OS === 'web' ? 0 : insets.top }, nativeDark && { backgroundColor: theme.pageBg }]}>
        <View style={[st.header, nativeDark && { backgroundColor: theme.card, borderBottomColor: theme.cardBorder }]}>
          <TouchableOpacity onPress={onClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }} accessibilityLabel="Close">
            <Feather name="x" size={24} color={nativeDark ? theme.text : '#111827'} />
          </TouchableOpacity>
          <Text style={[st.title, nativeDark && { color: theme.text }]} numberOfLines={1}>{title}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            {onEmail ? (
              <TouchableOpacity onPress={onEmail} disabled={emailing} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }} accessibilityLabel="Email Copy">
                {emailing ? <ActivityIndicator size="small" color="#2563eb" /> : <Feather name="mail" size={20} color="#2563eb" />}
              </TouchableOpacity>
            ) : null}
            <TouchableOpacity onPress={onDownload} disabled={downloading} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }} accessibilityLabel="Download">
              {downloading ? <ActivityIndicator size="small" color="#dc2626" /> : <Feather name="download" size={22} color="#dc2626" />}
            </TouchableOpacity>
          </View>
        </View>

        <View style={[st.body, nativeDark && { backgroundColor: theme.pageBg }]}>
          {Platform.OS === 'web' ? (
            React.createElement('iframe', {
              title: 'Invoice',
              srcDoc: html || '',
              style: { width: '100%', height: '100%', border: 0, background: '#fff' },
            })
          ) : (
            <NativeWebView
              originWhitelist={['*']}
              source={source}
              style={{ flex: 1, backgroundColor: '#fff' }}
              onLoadEnd={() => setLoading(false)}
              onLoadStart={() => setLoading(true)}
              scalesPageToFit
              setSupportMultipleWindows={false}
            />
          )}
          {loading && Platform.OS !== 'web' ? <ActivityIndicator style={StyleSheet.absoluteFill} color="#dc2626" /> : null}
        </View>

        <View style={[st.footer, { paddingBottom: Math.max(12, insets.bottom) }, nativeDark && { backgroundColor: theme.card, borderTopColor: theme.cardBorder }]}>
          <View style={st.btnRow}>
            {onEmail ? (
              <TouchableOpacity style={[st.btn, st.btnMail, emailing && { opacity: 0.6 }, nativeDark && { backgroundColor: theme.inputBg, borderColor: theme.cardBorder }]} onPress={onEmail} disabled={emailing} activeOpacity={0.85}>
                {emailing ? <ActivityIndicator size="small" color="#2563eb" /> : <Feather name="mail" size={15} color="#2563eb" />}
                <Text style={[st.btnMailText, nativeDark && { color: theme.textSecondary }]}>{emailing ? 'Sending…' : 'Email Copy'}</Text>
              </TouchableOpacity>
            ) : null}
            <TouchableOpacity style={[st.btn, st.btnPrimary, downloading && { opacity: 0.6 }]} onPress={onDownload} disabled={downloading} activeOpacity={0.85}>
              <Feather name="download" size={15} color="#fff" />
              <Text style={st.btnText}>{downloading ? 'Preparing…' : 'Download PDF'}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#fff' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#e5e7eb', gap: 12 },
  title: { flex: 1, textAlign: 'center', fontSize: 16, fontWeight: '700', color: '#111827' },
  body: { flex: 1, backgroundColor: '#f3f4f6' },
  footer: { paddingHorizontal: 16, paddingTop: 10, borderTopWidth: 1, borderTopColor: '#e5e7eb', backgroundColor: '#fff' },
  btnRow: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  btn: { flex: 1, flexDirection: 'row', gap: 7, alignItems: 'center', justifyContent: 'center', borderRadius: 10, paddingVertical: 12 },
  btnPrimary: { backgroundColor: '#dc2626' },
  btnMail: { backgroundColor: '#eff6ff', borderWidth: 1, borderColor: '#bfdbfe' },
  btnText: { color: '#fff', fontSize: 14, fontWeight: '800' },
  btnMailText: { color: '#2563eb', fontSize: 14, fontWeight: '800' },
});
