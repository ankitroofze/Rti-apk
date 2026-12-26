import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { isIdbMediaUri, resolveIdbMediaUriToObjectUrl, storeWebUriToIdbMedia } from './webMediaStore';

// Store browser-selected media outside localStorage so large files survive a
// payment redirect without exceeding the browser's small storage quota.
async function mapDraft(value, restore) {
  if (typeof value === 'string' && Platform.OS === 'web') {
    if (restore && isIdbMediaUri(value)) {
      const uri = await resolveIdbMediaUriToObjectUrl(value);
      if (!uri) throw new Error('A saved attachment could not be restored.');
      return uri;
    }
    if (!restore && /^(blob:|data:)/i.test(value)) {
      const uri = await storeWebUriToIdbMedia(value, { prefix: 'post-draft' });
      if (!isIdbMediaUri(uri)) throw new Error('Could not save an attachment.');
      return uri;
    }
  }
  if (Array.isArray(value)) return Promise.all(value.map((item) => mapDraft(item, restore)));
  if (value && typeof value === 'object') {
    const entries = await Promise.all(Object.entries(value).map(async ([key, item]) => [key, await mapDraft(item, restore)]));
    return Object.fromEntries(entries);
  }
  return value;
}

export async function savePostFormDraft(key, value) {
  await AsyncStorage.setItem(key, JSON.stringify(await mapDraft(value, false)));
}

export async function loadPostFormDraft(key) {
  const raw = await AsyncStorage.getItem(key);
  return raw ? mapDraft(JSON.parse(raw), true) : null;
}
