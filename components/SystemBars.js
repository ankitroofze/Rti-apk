import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';
import { useTheme } from '../contexts/ThemeContext';

export default function SystemBars() {
  const { isDark } = useTheme();

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    // Edge-to-edge draws the menu background behind the Android buttons.
    const applyButtons = async () => {
      try {
        const NavigationBar = require('expo-navigation-bar');
        await NavigationBar.setButtonStyleAsync(isDark ? 'light' : 'dark');
      } catch (error) {
        if (__DEV__) console.warn('Android navigation buttons', error);
      }
    };
    applyButtons();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') applyButtons();
    });
    return () => sub.remove();
  }, [isDark]);

  return null;
}
