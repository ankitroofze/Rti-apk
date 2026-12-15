import { SIDEBAR_MENU_ITEMS, STATE_LABELS, FALLBACK_DISTRICT_MAP } from '../constants/homeData';
import { Platform } from 'react-native';
import { normalizeFrameTemplateId } from '../constants/frameTemplates';

const MEDIA_ORIGIN = process.env.EXPO_PUBLIC_API_ORIGIN || 'https://uatapi.bhartiyamahitiadhikar.com';
export function resolveMediaUrl(path) {
  const value = String(path || '').trim();
  if (!value) return '';
  if (/^(https?:|blob:|data:|file:|content:|ph:|asset:)/i.test(value)) return value;
  if (value.startsWith('//')) return `https:${value}`;
  const clean = value.replace(/^\/+/, '');
  if (clean.startsWith('storage/')) {
    return `${MEDIA_ORIGIN}/${clean}`;
  }
  return `${MEDIA_ORIGIN}/storage/${clean}`;
}

export function stripHtml(value) {
  return String(value || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

export function isValidImageUrl(url) {
  if (!url || typeof url !== 'string') return false;
  const value = url.trim();
  if (!value || value === 'null' || value === 'undefined') return false;
  // if (value.startsWith('http://localhost')) return false;

  // Web-picked images often come through as blob URLs and should render in-session.
  if (value.startsWith('blob:')) return true;

  // Allow local URIs on native; they don't survive web reloads and typically won't render on web.
  if (value.startsWith('file://')) return Platform.OS !== 'web';
  if (value.startsWith('content://')) return Platform.OS !== 'web';
  if (value.startsWith('ph://')) return Platform.OS !== 'web';
  if (value.startsWith('asset://')) return Platform.OS !== 'web';

  // `data:` URIs are fine (useful for web persistence).
  return true;
}

export function getProfilePhotoUri(profile) {
  const uri = [
    profile?.profile_image,
    profile?.profile_image_url,
    profile?.profile_photo,
    profile?.profile_photo_url,
    profile?.avatar,
    profile?.avatar_url,
    profile?.author_profile_image,
  ].find(isValidImageUrl);
  return uri?.trim() || '';
}

export function buildPlaceholderImage(seedKey) {
  return '';
}

export function getMenuPresentation(menuKey) {
  return SIDEBAR_MENU_ITEMS.find((item) => item.key === menuKey) || SIDEBAR_MENU_ITEMS[0];
}

export function getMenuLabel(menuItem, commonCopy) {
  if (!menuItem) return '';
  return commonCopy?.[menuItem.labelKey] || menuItem.fallbackLabel || menuItem.labelKey;
}

export function getLocalizedCategoryLabel(categoryLabel, commonCopy) {
  const matchedMenuItem = SIDEBAR_MENU_ITEMS.find((item) => item.fallbackLabel === categoryLabel);
  if (!matchedMenuItem) return categoryLabel;
  return getMenuLabel(matchedMenuItem, commonCopy);
}

export function getLocalizedSeatLabel(seatLabel, commonCopy) {
  if (!seatLabel || seatLabel === 'Reporter') return commonCopy?.reporter || 'Reporter';
  return getLocalizedCategoryLabel(seatLabel, commonCopy) || seatLabel;
}

export function inferMenuTagsFromText(item) {
  const category = String(item?.report_type || item?.category || '').trim().toLowerCase();
  const haystack = [item?.title, category, item?.description, item?.excerpt]
    .join(' ').toLowerCase();
  const tags = ['latest'];
  // The selected report type is saved with the news and is the authoritative
  // Home category. Text matching below supports old posts only.
  const categoryTags = {
    india: 'india', national: 'india', politics: 'politics', business: 'business',
    sports: 'sports', technology: 'technology', entertainment: 'entertainment',
    health: 'health', education: 'education',
  };
  if (categoryTags[category]) tags.push(categoryTags[category]);
  if (/politic|govern|minister|assembly|parliament|policy/.test(haystack)) tags.push('politics', 'latest_political');
  if (/election|poll|vote|ballot|campaign/.test(haystack)) tags.push('elections', 'politics', 'latest_political');
  if (/viral|trending|share|clip|popular/.test(haystack)) tags.push('viral');
  if (/astrology|planet|zodiac/.test(haystack)) tags.push('astrology');
  if (/horoscope|rashifal|hindi horoscope/.test(haystack)) tags.push('horoscope_hindi', 'astrology');
  if (/english horoscope/.test(haystack)) tags.push('horoscope_english', 'astrology');
  return Array.from(new Set(tags));
}

function isStoryFromToday(story) {
  const rawDate = story?.createdAt || story?.created_at || story?.date || story?.publishedAgo;
  const date = new Date(rawDate || 0);
  if (!Number.isFinite(date.getTime())) return false;
  const today = new Date();
  return date.getFullYear() === today.getFullYear()
    && date.getMonth() === today.getMonth()
    && date.getDate() === today.getDate();
}

export function normalizeStoryItem(item, index = 0) {
  if (!item) return null;
  const title = String(item.title || item.tittle || '').trim();
  if (!title) return null;

  const mediaTypeNum = Number(item.media_type ?? item.mediaType);
  const isVideoMediaType = mediaTypeNum === 2 || String(item.mediaType || '').toLowerCase() === 'video' || String(item.media_type || '').toLowerCase() === 'video';
  const isFileMediaType = mediaTypeNum === 3 || String(item.mediaType || '').toLowerCase() === 'file' || String(item.media_type || '').toLowerCase() === 'file';
  const isImageMediaType = mediaTypeNum === 1 || String(item.mediaType || '').toLowerCase() === 'image' || String(item.media_type || '').toLowerCase() === 'image';

  const isVideoExt = (u) => {
    const raw = String(u || '').split('?')[0].split('#')[0].toLowerCase();
    return /\.(mp4|m4v|webm|mov|mkv|3gp|avi|flv)$/i.test(raw);
  };
  const isFileExt = (u) => {
    const raw = String(u || '').split('?')[0].split('#')[0].toLowerCase();
    return /\.(pdf|docx?|xlsx?|txt|csv)$/i.test(raw);
  };

  const rawVideo = item.video || item.video_url || item.videoUrl || item.videoUri || (isVideoMediaType ? (item.media || item.media_url) : null) || (isVideoExt(item.media) ? item.media : null);
  const rawFile = item.file || item.file_url || (isFileMediaType ? item.media : null) || (isFileExt(item.media) ? item.media : null);

  const resolvedVideo = rawVideo ? resolveMediaUrl(typeof rawVideo === 'string' ? rawVideo : (rawVideo?.uri || '')) : null;
  const resolvedFile = rawFile ? (typeof rawFile === 'object' ? rawFile : { uri: resolveMediaUrl(rawFile), name: item.file_name || item.media_name || 'document' }) : null;

  const rawImage =
    (Array.isArray(item.images) ? item.images.find((u) => isValidImageUrl(u) && !String(u).includes('picsum.photos')) : '') ||
    (isValidImageUrl(item.image) && !String(item.image).includes('picsum.photos') ? item.image : '') ||
    (isImageMediaType && isValidImageUrl(item.media) ? resolveMediaUrl(item.media) : '');
  const storyImage = rawImage || '';

  let resolvedMediaType = 'None';
  if (resolvedVideo || isVideoMediaType) resolvedMediaType = 'Video';
  else if (resolvedFile || isFileMediaType) resolvedMediaType = 'File';
  else if (storyImage || (Array.isArray(item.images) && item.images.length > 0)) resolvedMediaType = 'Image';
  else if (item.mediaType && typeof item.mediaType === 'string') resolvedMediaType = item.mediaType;

  return {
    id: item.id || `story-${index}`,
    author_id: item.author_id ?? null,
    createdBy: String(item.createdBy || item.created_by || '').trim().toLowerCase(),
    title,
    excerpt: stripHtml(item.excerpt || item.subtitle || item.description || ''),
    description: stripHtml(item.description || item.subtitle || item.excerpt || ''),
    category: item.category || 'Latest News',
    report_type: item.report_type || item.category || '',
    language: String(item.language || item.lang || item.news_language || '').trim().toLowerCase(),
    menuTags: Array.isArray(item.menuTags) && item.menuTags.length
      ? Array.from(new Set(['latest', ...item.menuTags]))
      : inferMenuTagsFromText(item),
    state: item.state || 'National',
    district: item.district || '',
    taluka: item.taluka || '',
    author_name: item.author_name || item.author || 'RTI Desk',
    author_profile_image: item.author_profile_image || '',
    author_seat_name: item.author_seat_name || item.authorSeatName || 'Reporter',
    author_role_label: item.author_role_label || item.authorRoleLabel || '',
    author_has_blue_tick: Boolean(item.author_has_blue_tick || item.authorHasBlueTick || item.createdByBlueTick || item.has_blue_tick || false),
    author_is_premium: Boolean(item.author_is_premium || item.isPremium || false),
    author_is_subscriber: Boolean(item.author_is_subscriber || item.createdBySubscriber || false),
    image: storyImage,
    images: Array.isArray(item.images) && item.images.length
      ? item.images.map((u) => resolveMediaUrl(u)).filter((u) => isValidImageUrl(u) && !String(u).includes('picsum.photos'))
      : (storyImage ? [storyImage] : []),
    video: resolvedVideo || null,
    file: resolvedFile || null,
    media: resolvedVideo || (item.media ? resolveMediaUrl(item.media) : ''),
    media_type: isVideoMediaType ? 2 : isFileMediaType ? 3 : isImageMediaType ? 1 : (item.media_type ? Number(item.media_type) : 0),
    mediaType: resolvedMediaType,
    // Frame / template (Home, All Feed, Details sab jagah same dikhe) — backend snake_case aur camelCase dono support
    useFrame: (item.use_frame ?? item.useFrame) === undefined || (item.use_frame ?? item.useFrame) === null
      ? Boolean(String(item.frame_template ?? item.frameTemplate ?? item.template_id ?? item.templateId ?? item.frame_id ?? item.frameId ?? '').trim())
      : [1, '1', true, 'true'].includes(typeof (item.use_frame ?? item.useFrame) === 'string' ? (item.use_frame ?? item.useFrame).toLowerCase() : (item.use_frame ?? item.useFrame)),
    frameTemplate: normalizeFrameTemplateId(item.frame_template ?? item.frameTemplate ?? item.template_id ?? item.templateId ?? item.frame_id ?? item.frameId ?? ''),
    frameMerged: [1, '1', true, 'true'].includes(item.frame_merged ?? item.frameMerged ?? item.is_frame_merged),
    musicUrl: String(item.music_url ?? item.musicUrl ?? '').trim(),
    musicVolume: Number.isFinite(Number(item.music_volume ?? item.musicVolume)) ? Number(item.music_volume ?? item.musicVolume) : 0.6,
    muteOriginal: Boolean(item.muteOriginal) || [1, '1', true, 'true'].includes(item.mute_original),
    voiceUri: item.voice_url ? resolveMediaUrl(item.voice_url) : (item.voice ? resolveMediaUrl(item.voice) : (item.voiceUri || null)),
    date: item.date || '05 May 2026',
    createdAt: item.createdAt || item.created_at || item.date || '',
    publishedAgo: item.publishedAgo || 'Updated recently',
    views: Number(item.views || 0),
    likes: Number(item.likes || 0),
    comments: Number(item.comments || 0),
    shares: Number(item.shares || 0),
    liked_by: Array.isArray(item.liked_by) ? item.liked_by : [],
       liked_by_me: item.liked_by_me === undefined ? undefined : Boolean(item.liked_by_me),
    latest_comments: Array.isArray(item.latest_comments) ? item.latest_comments.slice(0, 2) : [],
    bookmarked: Boolean(item.bookmarked),
    comments_list: Array.isArray(item.comments_list) ? item.comments_list : [],
  };
}

export function dedupeStories(stories) {
  return stories.filter((s, i, arr) => arr.findIndex((c) => c.id === s.id) === i);
}

export function storyMatchesMenu(story, menuKey) {
  if (!story) return false;
  if (!menuKey || menuKey === 'all') return true;
  // Latest News is deliberately today's posts only, not a synonym for All.
  if (menuKey === 'latest') return isStoryFromToday(story);
  if (menuKey === 'states') return true;
  return Array.isArray(story.menuTags) && story.menuTags.includes(menuKey);
}

export function buildHomeStateFromParams(routeParams = {}) {
  const initialView = routeParams.initialView === 'states' ? 'states' : 'feed';
  const requestedMenuKey = routeParams.initialMenuKey || (initialView === 'states' ? 'states' : 'all');
  const selectedMenuKey = (requestedMenuKey === 'all' || SIDEBAR_MENU_ITEMS.some((item) => item.key === requestedMenuKey))
    ? requestedMenuKey
    : initialView === 'states' ? 'states' : 'all';
  return {
    nextViewMode: initialView,
    nextMenuKey: selectedMenuKey,
    nextStateName: String(routeParams.initialStateName || '').trim(),
  };
}

export function buildPanelContent({ viewMode, selectedMenuKey, selectedStateName, districtCount, commonCopy, homeCopy }) {
  if (selectedStateName) {
    return {
      eyebrow: homeCopy.selectedPlaceEyebrow,
      title: `${selectedStateName} ${homeCopy.selectedPlaceTitleSuffix}`,
      subtitle: districtCount
        ? `${selectedStateName}: ${homeCopy.selectedPlaceSubtitleWithData}`
        : `${selectedStateName}: ${homeCopy.selectedPlaceSubtitleEmpty}`,
    };
  }
  if (viewMode === 'states' || selectedMenuKey === 'states') {
    return { eyebrow: homeCopy.choosePlaceEyebrow, title: homeCopy.choosePlaceTitle, subtitle: homeCopy.choosePlaceSubtitle };
  }
  if (selectedMenuKey !== 'latest') {
    const activeMenu = getMenuPresentation(selectedMenuKey);
    return { eyebrow: getMenuLabel(activeMenu, commonCopy), title: getMenuLabel(activeMenu, commonCopy), subtitle: homeCopy.focusedMenuSubtitle };
  }
  return { eyebrow: homeCopy.latestEyebrow, title: homeCopy.latestTitle, subtitle: homeCopy.latestSubtitle };
}

export function uniqueValues(values) {
  return Array.from(new Set(values.filter(Boolean)));
}

export function buildStateDistrictList(stories, stateName) {
  if (!stateName) return [];
  const normalizedState = String(stateName).trim().toLowerCase();
  const storyDistricts = stories
    .filter((s) => String(s.state || '').trim().toLowerCase() === normalizedState)
    .flatMap((s) => [s.district, s.taluka])
    .map((v) => String(v || '').trim())
    .filter(Boolean);
  const fallbackDistricts = FALLBACK_DISTRICT_MAP[stateName] || [
    `${stateName} City`, `${stateName} Central`, `${stateName} North`, `${stateName} South`, `${stateName} Rural`,
  ];
  return uniqueValues([...storyDistricts, ...fallbackDistricts]);
}

export function createTemplateStory({ storyId, menuKey, stateName, districtName, indexOffset = 0 }) {
  const menuPresentation = getMenuPresentation(menuKey);
  const cityName = districtName || 'State Desk';
  const titleMap = {
    latest: `${stateName} desk shares a fresh RTI citizen update from ${cityName}`,
    politics: `${stateName} politics tracker reviews governance files from ${cityName}`,
    elections: `${stateName} election watch opens a new transparency brief in ${cityName}`,
    viral: `${stateName} public-interest explainer from ${cityName} is being shared widely`,
    astrology: `${stateName} audience gets a fresh astrology bulletin from ${cityName}`,
    horoscope_hindi: `${stateName} Hindi horoscope readers get a new morning bulletin`,
    horoscope_english: `${stateName} English horoscope desk publishes a fresh daily roundup`,
    latest_political: `${stateName} political desk highlights new accountability questions in ${cityName}`,
  };
  const excerptMap = {
    latest: 'A quick public-interest summary is highlighting local records, pending replies, and what citizens should track next.',
    politics: 'The update follows decisions, ministerial responses, and how official files are moving through the system.',
    elections: 'Voter-facing transparency promises are being compared with on-ground documents and department replies.',
    viral: 'Community groups are rapidly circulating the story because the issue feels practical, local, and easy to follow.',
    astrology: 'This lighter-format bulletin keeps readers engaged while the news desk experiments with broader lifestyle coverage.',
    horoscope_hindi: 'The Hindi-first bulletin is pairing familiar horoscope cues with short newsroom suggestions and timely updates.',
    horoscope_english: 'The English edition mixes a quick zodiac note with a concise city briefing for returning readers.',
    latest_political: 'The roundup packages governance updates, public records access, and accountability questions in one place.',
  };
  return normalizeStoryItem({
    id: storyId,
    title: titleMap[menuKey] || titleMap.latest,
    excerpt: excerptMap[menuKey] || excerptMap.latest,
    description: `${excerptMap[menuKey] || excerptMap.latest} This placeholder card keeps every state and category view populated.`,
    category: menuPresentation.fallbackLabel,
    menuTags: ['latest', menuKey],
    state: stateName, district: districtName, taluka: cityName,
    author_name: 'RTI News Desk',
    author_profile_image: `https://i.pravatar.cc/96?u=${encodeURIComponent(storyId)}`,
    author_seat_name: menuPresentation.fallbackLabel,
    author_is_premium: indexOffset % 2 === 0,
    image: buildPlaceholderImage(storyId), images: [buildPlaceholderImage(storyId)],
    date: '05 May 2026', publishedAgo: `${12 + indexOffset * 7} min ago`,
    views: 18 + indexOffset * 11, likes: 3 + indexOffset * 2, comments: 1 + indexOffset, shares: 1 + indexOffset,
  }, indexOffset);
}

export function buildStateStories(stateName, menuKey) {
  const activeMenuKey = menuKey === 'states' ? 'latest' : menuKey;
  const fallbackDistricts = FALLBACK_DISTRICT_MAP[stateName] || [`${stateName} Central`, `${stateName} North`, `${stateName} South`];
  return fallbackDistricts.slice(0, 3).map((districtName, index) =>
    createTemplateStory({ storyId: `state-story-${stateName}-${index}-${activeMenuKey}`, menuKey: activeMenuKey, stateName, districtName, indexOffset: index })
  );
}

export function buildCategoryStories(menuKey) {
  return ['Maharashtra', 'Uttar Pradesh', 'Karnataka', 'Tamil Nadu', 'West Bengal'].map((stateName, index) =>
    createTemplateStory({ storyId: `category-story-${menuKey}-${stateName}-${index}`, menuKey, stateName, districtName: `${stateName} Bureau`, indexOffset: index })
  );
}

export function ensureStoryCount(stories, { selectedMenuKey, selectedStateName }) {
  const workingStories = [...stories];
  const safeMenuKey = selectedMenuKey === 'states' ? 'latest' : selectedMenuKey;
  if (selectedStateName) {
    workingStories.push(...buildStateStories(selectedStateName, safeMenuKey));
  } else if (safeMenuKey && safeMenuKey !== 'latest') {
    workingStories.push(...buildCategoryStories(safeMenuKey));
  }
  const dedupedStories = dedupeStories(workingStories);
  let autoFillIndex = 0;
  while (dedupedStories.length < 10) {
    const fallbackState = selectedStateName || STATE_LABELS[autoFillIndex % STATE_LABELS.length];
    dedupedStories.push(createTemplateStory({
      storyId: `autofill-story-${safeMenuKey}-${fallbackState}-${autoFillIndex}`,
      menuKey: safeMenuKey || 'latest', stateName: fallbackState,
      districtName: `${fallbackState} Desk`, indexOffset: autoFillIndex,
    }));
    autoFillIndex += 1;
  }
  return dedupeStories(dedupedStories);
}

// ─────────────────────────────────────────────────────────────
// HOME SEARCH — title, description, state, district, taluka, category/menu tags
// aur USER NAME (author / reporter / role / seat / email) — sab ek saath search hote hain.
// Android, iOS aur Web teeno par yahi function chalta hai.
// ─────────────────────────────────────────────────────────────
const _searchNorm = (v) => String(v ?? '')
  .normalize('NFC')
  .toLowerCase()
  .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
  .replace(/\s+/g, ' ')
  .trim();

export function normalizeSearchText(value) {
  return _searchNorm(value);
}

// Return 0 => match nahi. Zyada number => behtar match (naam / title se start hone wale upar).
export function scoreStorySearch(story, query) {
  const q = _searchNorm(query);
  if (!story || !q) return 0;
  const tokens = q.split(' ').filter(Boolean);
  if (!tokens.length) return 0;

  const personName = _searchNorm(
    story.author_name ||
    story.author?.name ||
    story.createdByName ||
    story.author ||
    story.owner_name ||
    story.author?.author_name ||
    ''
  );
  const personExtra = _searchNorm([
    story.author_seat_name,
    story.author_role_label,
    story.report_type,
    String(story.createdBy || story.author_email || '').split('@')[0],
  ].filter(Boolean).join(' '));
  const title = _searchNorm(story.title || story.tittle || story.heading || '');
  const place = _searchNorm([story.state, story.district, story.taluka, story.city, story.village].filter(Boolean).join(' '));
  const category = _searchNorm([
    story.category,
    Array.isArray(story.menuTags) ? story.menuTags.filter((t) => t !== 'latest').join(' ') : '',
  ].filter(Boolean).join(' '));
  const body = _searchNorm([story.description, story.excerpt, story.content, story.news_content, story.subTitle, story.sub_title, story.body].filter(Boolean).join(' '));

  const haystack = `${personName} ${personExtra} ${title} ${place} ${category} ${body}`;

  // Match check: agar saare tokens milte hain to full match; agar kam se kam 1 token milta hai to partial match
  const matchCount = tokens.filter((t) => haystack.includes(t)).length;
  if (matchCount === 0) return 0;

  let score = matchCount * 10;
  if (matchCount === tokens.length) score += 30; // all words matched

  if (personName.startsWith(q)) score += 120;
  else if (personName.includes(q)) score += 80;
  else if (tokens.every((t) => personName.split(' ').some((w) => w.startsWith(t)))) score += 60;
  else if (tokens.some((t) => personName.includes(t))) score += 30;

  if (title.startsWith(q)) score += 100;
  else if (title.includes(q)) score += 70;
  else if (tokens.every((t) => title.includes(t))) score += 40;
  else if (tokens.some((t) => title.includes(t))) score += 20;

  if (place.includes(q)) score += 40;
  if (category.includes(q)) score += 35;
  if (personExtra.includes(q)) score += 25;
  if (body.includes(q)) score += 15;

  return score;
}

export function storyMatchesSearch(story, query) {
  return scoreStorySearch(story, query) > 0;
}
