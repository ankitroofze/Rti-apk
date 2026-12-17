// contexts/ThemeContext.js
import React, { createContext, useContext, useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useColorScheme as useDeviceColorScheme, Platform, StatusBar, Text, TextInput } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { webThemeCss } from '../theme/webColors';

const THEME_STORAGE_KEY = 'app_theme_mode';

function isThemeMode(value) {
  return value === 'light' || value === 'dark' || value === 'system';
}

function getInitialThemeMode() {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    try {
      const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (isThemeMode(saved)) return saved;
    } catch {
      // The async storage path below also works when storage is unavailable.
    }
  }
  // Native app ko pehli render se phone ke system dark/light mode ke saath
  // align rakho. Saved preference AsyncStorage se iske baad override hogi.
  return Platform.OS === 'web' ? 'light' : 'system';
}

export const lightTheme = {
  mode: 'light',
  isDark: false,
  background: '#ffffff',
  pageBg: '#f8fafc',
  card: '#ffffff',
  cardBorder: '#e2e8f0',
  text: '#0f172a',
  textSecondary: '#475569',
  textMuted: '#94a3b8',
  border: '#e2e8f0',
  inputBg: '#ffffff',
  navBg: '#ffffff',
  navBorder: '#e2e8f0',
  primary: '#ea580c',
  accent: '#2563eb',
  success: '#16a34a',
  danger: '#e11d48',
  divider: '#f1f5f9',
};

export const darkTheme = {
  mode: 'dark',
  isDark: true,
  // Web ke dark mode jaisa softer navy palette; pure black cards avoid karein.
  background: '#131c31',
  pageBg: '#131c31',
  card: '#1b273d',
  cardBorder: '#394866',
  text: '#f8fafc',
  textSecondary: '#dbe7f7',
  textMuted: '#b7c5d9',
  border: '#394866',
  inputBg: '#24324a',
  navBg: '#18233a',
  navBorder: '#394866',
  primary: '#f97316',
  accent: '#3b82f6',
  success: '#22c55e',
  danger: '#f43f5e',
  divider: '#1e293b',
};

const ThemeContext = createContext({
  themeMode: 'light',
  isDark: false,
  theme: lightTheme,
  colors: lightTheme,
  toggleTheme: () => {},
  setThemeMode: () => {},
});

export function ThemeProvider({ children }) {
  const deviceColorScheme = useDeviceColorScheme();
  const [themeMode, setThemeModeState] = useState(getInitialThemeMode);
  const themeChanged = useRef(false);
  const baseTextStyle = useRef(Text.defaultProps?.style);
  const baseTextInputStyle = useRef(TextInput.defaultProps?.style);

  useEffect(() => {
    (async () => {
      try {
        const saved = await AsyncStorage.getItem(THEME_STORAGE_KEY);
        if (!themeChanged.current && isThemeMode(saved)) {
          setThemeModeState(saved);
        }
      } catch (e) {
        console.error('Failed to load theme mode:', e);
      }
    })();
  }, []);

  const setThemeMode = useCallback(async (mode) => {
    try {
      themeChanged.current = true;
      setThemeModeState(mode);
      await AsyncStorage.setItem(THEME_STORAGE_KEY, mode);
    } catch (e) {
      console.error('Failed to save theme mode:', e);
    }
  }, []);

  const isDark = useMemo(() => {
    if (themeMode === 'system') {
      return deviceColorScheme === 'dark';
    }
    return themeMode === 'dark';
  }, [themeMode, deviceColorScheme]);

  const toggleTheme = useCallback(() => {
    const nextMode = isDark ? 'light' : 'dark';
    setThemeMode(nextMode);
  }, [isDark, setThemeMode]);

  const activeTheme = useMemo(() => {
    return isDark ? darkTheme : lightTheme;
  }, [isDark]);

  // Native Text/TextInput without an explicit color should follow the active
  // theme too. Screen-level colors still take precedence when intentionally set.
  useEffect(() => {
    if (Platform.OS === 'web') return;

    Text.defaultProps = Text.defaultProps || {};
    Text.defaultProps.style = [{ color: activeTheme.text }, baseTextStyle.current].filter(Boolean);

    TextInput.defaultProps = TextInput.defaultProps || {};
    TextInput.defaultProps.style = [
      { color: activeTheme.text, backgroundColor: activeTheme.inputBg },
      baseTextInputStyle.current,
    ].filter(Boolean);
    TextInput.defaultProps.placeholderTextColor = activeTheme.textMuted;
    TextInput.defaultProps.selectionColor = activeTheme.primary;
    TextInput.defaultProps.keyboardAppearance = isDark ? 'dark' : 'light';
  }, [activeTheme, isDark]);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;

    const root = document.documentElement;
    root.setAttribute('data-theme', isDark ? 'dark' : 'light');
    const existingStyle = document.getElementById('app-theme-global-styles');
    if (!existingStyle) {
      const sheet = document.createElement('style');
      sheet.id = 'app-theme-global-styles';
      sheet.textContent = `${webThemeCss()}
        html[data-theme="dark"] body,
        html[data-theme="dark"] #root { background-color: #131c31; color: #f8fafc; }
        html[data-theme="dark"] #root [style*="background-color: rgb(255, 255, 255)"],
        html[data-theme="dark"] #root [style*="background-color: rgb(248, 250, 252)"],
        html[data-theme="dark"] #root [style*="background-color: rgb(247, 247, 247)"],
        html[data-theme="dark"] #root [style*="background-color: rgb(248, 248, 248)"],
        html[data-theme="dark"] #root [style*="background-color: rgb(247, 244, 240)"],
        html[data-theme="dark"] #root [style*="background-color: rgb(248, 249, 251)"],
        html[data-theme="dark"] #root [style*="background-color: rgb(250, 250, 250)"],
        html[data-theme="dark"] #root [style*="background-color: rgb(250, 251, 253)"],
        html[data-theme="dark"] #root [style*="background-color: rgb(245, 245, 245)"],
        html[data-theme="dark"] #root [style*="background-color: rgb(255, 255, 255)"] * { color: #f8fafc; }
        html[data-theme="dark"] #root [style*="color: rgb(17, 17, 17)"],
        html[data-theme="dark"] #root [style*="color: rgb(15, 23, 42)"],
        html[data-theme="dark"] #root [style*="color: rgb(0, 0, 0)"],
        html[data-theme="dark"] #root [style*="color: rgb(55, 65, 81)"],
        html[data-theme="dark"] #root [style*="color: rgb(34, 34, 34)"],
        html[data-theme="dark"] #root [style*="color: rgb(51, 51, 51)"],
        html[data-theme="dark"] #root [style*="color: rgb(85, 85, 85)"],
        html[data-theme="dark"] #root [style*="color: rgb(102, 102, 102)"],
        html[data-theme="dark"] #root [style*="color: rgb(31, 41, 55)"] { color: #f8fafc !important; }
        html[data-theme="dark"] #root [data-rti-surface="card"] { background-color: #1b273d !important; color: #f8fafc !important; }
        html[data-theme="dark"] #root .qm-root,
        html[data-theme="dark"] #root .qm-shell,
        html[data-theme="dark"] #root .qm-topbar,
        html[data-theme="dark"] #root .qm-content-panel,
        html[data-theme="dark"] #root .qm-card,
        html[data-theme="dark"] #root .qm-stat { background-color: #1b273d; color: #f8fafc; border-color: #394866; }
        html[data-theme="dark"] #root .qm-main { background-color: #131c31; }
        html[data-theme="dark"] #root .qm-page-title,
        html[data-theme="dark"] #root .qm-logo,
        html[data-theme="dark"] #root .qm-stat-value,
        html[data-theme="dark"] #root .qm-card-name { color: #f8fafc !important; }
        html[data-theme="dark"] #root .qm-card-desc { color: #b7c5d9; }
        html[data-theme="dark"] #root .qm-card.danger { background-color: #312438; }
        html[data-theme="dark"] #root .qm-card.ecome { background: linear-gradient(180deg, #79070d 0%, #a7010c 45%, #8f000a 100%); }
      `;
      document.head.appendChild(sheet);
    }

    if (document.body) {
      document.body.style.backgroundColor = activeTheme.background;
      document.body.style.color = activeTheme.text;
    }
  }, [isDark, activeTheme]);

  const contextValue = useMemo(() => ({
    themeMode,
    isDark,
    theme: activeTheme,
    colors: activeTheme,
    toggleTheme,
    setThemeMode,
  }), [themeMode, isDark, activeTheme, toggleTheme, setThemeMode]);

  return (
    <ThemeContext.Provider value={contextValue}>
      <StatusBar
        barStyle={isDark ? 'light-content' : 'dark-content'}
        backgroundColor="transparent"
        translucent
      />
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) {
    return {
      themeMode: 'light',
      isDark: false,
      theme: lightTheme,
      colors: lightTheme,
      toggleTheme: () => {},
      setThemeMode: () => {},
    };
  }
  return context;
}

export default ThemeContext;
