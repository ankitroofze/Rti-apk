import React, { useState } from 'react';
import { View,  TouchableOpacity, StyleSheet, ScrollView, Modal, Platform } from 'react-native';
import { Text } from './LocalizedText';
import { Ionicons } from '@expo/vector-icons';
import { HOME_CATEGORY_PILLS } from '../constants/homeData';
import { useTheme } from '../contexts/ThemeContext';

const VISIBLE_COUNT = 9; // "All" + 8 pills visible, baaki "More" ke andar



  export default function MarqueeMenuBar({ activeMenuKey, onSelectMenu, commonCopy }) {
  const { isDark, theme } = useTheme();
  const nativeDark = Platform.OS !== 'web' && isDark;
  const renderPill = (item) => {
    const isActive = (activeMenuKey || 'all') === item.key;
    const label =
      commonCopy?.[item.key] ||
      commonCopy?.[item.labelKey] ||
      (item.key === 'latest' ? commonCopy?.latestNews : null) ||
      item.label;
    return (
      <TouchableOpacity
        key={item.key}
        style={styles.tab}
        onPress={() => onSelectMenu(item.key)}
        activeOpacity={0.82}
      >
        <Text style={[styles.tabLabel, nativeDark && { color: theme.textSecondary }, isActive && styles.tabLabelActive]}>
          {label}
        </Text>
        {isActive ? <View style={styles.tabUnderline} /> : null}
      </TouchableOpacity>
    );
  };

  return (
    <View style={[styles.outerWrapper, nativeDark && { backgroundColor: theme.card, borderBottomColor: theme.cardBorder }]}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={[styles.track, nativeDark && { backgroundColor: theme.card }]}
        style={[styles.trackScroll, nativeDark && { backgroundColor: theme.card }]}
      >
             {HOME_CATEGORY_PILLS.filter((item) => !(item.key === 'india' && Platform.OS === 'web')).map(renderPill)}
      </ScrollView>
    </View>
  );
}

const ACTIVE_RED = '#dc2626';

const styles = StyleSheet.create({
  // full-width bottom-border strip, but centers its inner content
  outerWrapper: {
    width: '100%',
    backgroundColor: '#ffffff',
    borderTopWidth: 0,
    alignItems: 'center',
    marginBottom: 0,
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
    ...Platform.select({
      web: { boxShadow: '0px 1px 2px rgba(15, 23, 42, 0.15)' },
      default: { shadowColor: '#000000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.15, shadowRadius: 1.5, elevation: 1 },
    }),
  },
  trackScroll: { width: '100%' },
  track: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    gap: 15,
    paddingVertical: 0,
    minHeight: 40,
    backgroundColor: '#ffffff',
    ...(Platform.OS !== 'web' && {
      shadowColor: '#0f172a',
      shadowOffset: { width: 0, height: 3 },
      shadowOpacity: 0.12,
      shadowRadius: 5,
      elevation: 4,
    }),
    ...(Platform.OS === 'web' && {
      boxShadow: '0px 3px 5px rgba(15, 23, 42, 0.12)',
    }),
  },

  // ── Category tabs (selected = red text + red underline) ──
  tab: { alignItems: 'center', paddingHorizontal: 10, paddingVertical: 8 },
  tabLabel: {
    fontSize: 14.5,
    fontWeight: '400',
    color: '#4e5663',
    fontFamily: Platform.OS === 'web' ? "'Roboto', sans-serif" : 'Roboto_400Regular',
  },
  tabLabelActive: {
    color: ACTIVE_RED,
    fontWeight: '700',
  },
  tabUnderline: { marginTop: 4, height: 2, width: '100%', backgroundColor: ACTIVE_RED, borderRadius: 2 },

  // ── "More" dropdown (unused now, kept for later) ──
  pill: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, borderWidth: 1.5,
  },
  pillLabel: { fontSize: 12.5, fontWeight: '700' },
  moreBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 999,
    paddingHorizontal: 14, paddingVertical: 8, backgroundColor: '#ffffff',
  },
  moreBtnText: { fontSize: 12.5, fontWeight: '700', color: '#0f172a' },
  overlay: { flex: 1, backgroundColor: 'rgba(15,23,42,0.35)', justifyContent: 'flex-start', alignItems: 'flex-end' },
  moreDropdown: {
    marginTop: 120, marginRight: 20, backgroundColor: '#fff', borderRadius: 12, padding: 10, gap: 8,
    ...Platform.select({ web: { boxShadow: '0 10px 30px rgba(0,0,0,0.15)' } }),
  },
});
