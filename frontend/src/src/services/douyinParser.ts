export interface ParsedDouyinLink {
  rawInput: string;
  cleanUrl: string;
  videoId: string | null;
  shortCode: string | null;
  isShortLink: boolean;
  suggestedTitle: string;
}

const DOUYIN_URL_REGEX =
  /https?:\/\/(?:v\.douyin\.com\/[A-Za-z0-9_-]+\/?|(?:www\.|m\.)?(?:douyin\.com|iesdouyin\.com)\/[^\s"'<>]+)\/?/i;

export function parseDouyinInput(input: string): ParsedDouyinLink | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const match = trimmed.match(DOUYIN_URL_REGEX);
  if (!match) return null;

  const cleanUrl = match[0].replace(/[),.;!?]+$/, '');
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(cleanUrl);
  } catch {
    return null;
  }

  const host = parsedUrl.hostname.toLowerCase();
  const isShortLink = host === 'v.douyin.com';

  let videoId: string | null = null;
  let shortCode: string | null = null;

  if (isShortLink) {
    const segs = parsedUrl.pathname.split('/').filter(Boolean);
    shortCode = segs[0] ?? null;
  } else {
    const pathMatch = parsedUrl.pathname.match(/\/(?:video|note)\/(\d{10,25})/);
    const modalId = parsedUrl.searchParams.get('modal_id');
    const vid = parsedUrl.searchParams.get('vid');
    if (pathMatch?.[1]) {
      videoId = pathMatch[1];
    } else if (modalId && /^\d{10,25}$/.test(modalId)) {
      videoId = modalId;
    } else if (vid && /^\d{10,25}$/.test(vid)) {
      videoId = vid;
    }
  }

  // Extract caption if user pasted full Douyin share text
  const textWithoutUrl = trimmed
    .replace(match[0], '')
    .replace(/^\s*[\d.]+\s*/, '')
    .replace(/复制打开抖音[，,]?\s*(?:看看)?/g, '')
    .replace(/[#@]\S+/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  const cleanedCaption = textWithoutUrl
    .replace(/[a-zA-Z0-9/@._-]{10,}$/, '')
    .trim()
    .slice(0, 70);

  const fallbackLabel = videoId
    ? `Douyin #${videoId.slice(-6)}`
    : shortCode
    ? `Douyin ${shortCode}`
    : 'Video Douyin';

  return {
    rawInput: trimmed,
    cleanUrl,
    videoId,
    shortCode,
    isShortLink,
    suggestedTitle: cleanedCaption.length >= 3 ? cleanedCaption : fallbackLabel,
  };
}
