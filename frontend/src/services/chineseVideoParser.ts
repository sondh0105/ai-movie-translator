import { FilmFormat } from '../types/translator';

export type ChinesePlatformId =
  | 'douyin'
  | 'bilibili'
  | 'kuaishou'
  | 'iqiyi'
  | 'youku'
  | 'qq'
  | 'mgtv'
  | 'xiaohongshu'
  | 'weibo'
  | 'ixigua'
  | 'sohu'
  | 'migu'
  | 'direct_video'
  | 'other';

export interface ParsedChineseVideoLink {
  rawInput: string;
  cleanUrl: string;
  platform: ChinesePlatformId;
  platformLabel: string;
  videoId: string | null;
  shortCode: string | null;
  isShortLink: boolean;
  isDirectStream: boolean;
  defaultAspect: FilmFormat;
  suggestedTitle: string;
  workerHint: string;
}

const GENERIC_URL_REGEX = /https?:\/\/[^\s"'<>]+/i;

function detectPlatform(url: URL): {
  platform: ChinesePlatformId;
  platformLabel: string;
  defaultAspect: FilmFormat;
  isShortLink: boolean;
  isDirectStream: boolean;
  workerHint: string;
} {
  const host = url.hostname.toLowerCase();
  const pathname = url.pathname.toLowerCase();

  if (/\.(mp4|mov|mkv|webm|m3u8)(\?|$)/i.test(pathname + url.search)) {
    return {
      platform: 'direct_video',
      platformLabel: 'Link video trực tiếp',
      defaultAspect: '16:9',
      isShortLink: false,
      isDirectStream: true,
      workerHint:
        pathname.endsWith('.m3u8')
          ? 'Luồng HLS (.m3u8) — Cloud Worker dùng ffmpeg/yt-dlp kéo về và xử lý tự động.'
          : 'File video trực tiếp (.mp4/.mov/.mkv) — có thể xem trước trực tiếp hoặc gửi Cloud Worker xử lý.',
    };
  }

  if (host.includes('douyin.com') || host.includes('iesdouyin.com')) {
    return {
      platform: 'douyin',
      platformLabel: 'Douyin',
      defaultAspect: '9:16',
      isShortLink: host === 'v.douyin.com',
      isDirectStream: false,
      workerHint: 'Cloud Render Worker dùng yt-dlp tải video Douyin. Nếu bị chặn captcha/IP, hãy tải file MP4 về rồi chọn "Tải từ máy".',
    };
  }

  if (host.includes('bilibili.com') || host === 'b23.tv') {
    return {
      platform: 'bilibili',
      platformLabel: 'Bilibili',
      defaultAspect: '16:9',
      isShortLink: host === 'b23.tv',
      isDirectStream: false,
      workerHint: 'Hỗ trợ tải video miễn phí từ Bilibili bằng yt-dlp trên Cloud Worker (một số video 1080p/thành viên cần cookie).',
    };
  }

  if (host.includes('kuaishou.com') || host.includes('chenzhongtech.com')) {
    return {
      platform: 'kuaishou',
      platformLabel: 'Kuaishou',
      defaultAspect: '9:16',
      isShortLink: host === 'v.kuaishou.com',
      isDirectStream: false,
      workerHint: 'Hỗ trợ lưu link Kuaishou vào hàng đợi để Cloud Worker dùng yt-dlp kéo video về.',
    };
  }

  if (host.includes('iqiyi.com') || host === 'iq.com' || host.endsWith('.iq.com')) {
    return {
      platform: 'iqiyi',
      platformLabel: 'iQIYI',
      defaultAspect: '16:9',
      isShortLink: false,
      isDirectStream: false,
      workerHint: 'Tập miễn phí trên iQIYI có thể được xử lý qua Cloud Worker; tập VIP có mã hóa DRM cần dùng file MP4 hợp pháp bạn đã có.',
    };
  }

  if (host.includes('youku.com')) {
    return {
      platform: 'youku',
      platformLabel: 'Youku',
      defaultAspect: '16:9',
      isShortLink: false,
      isDirectStream: false,
      workerHint: 'Hỗ trợ lưu link Youku vào hàng đợi cho Cloud Worker; tập VIP/DRM có thể cần tải file gốc hợp pháp.',
    };
  }

  if (host.includes('v.qq.com') || host.includes('wetv.vip')) {
    return {
      platform: 'qq',
      platformLabel: 'Tencent Video',
      defaultAspect: '16:9',
      isShortLink: false,
      isDirectStream: false,
      workerHint: 'Hỗ trợ lưu link Tencent Video / WeTV vào hàng đợi; tập VIP/DRM có thể cần dùng file MP4 tải sẵn.',
    };
  }

  if (host.includes('mgtv.com')) {
    return {
      platform: 'mgtv',
      platformLabel: 'MangoTV',
      defaultAspect: '16:9',
      isShortLink: false,
      isDirectStream: false,
      workerHint: 'Hỗ trợ lưu link MangoTV (MGTV) vào hàng đợi để Cloud Worker xử lý.',
    };
  }

  if (host.includes('xiaohongshu.com') || host === 'xhslink.com') {
    return {
      platform: 'xiaohongshu',
      platformLabel: 'Xiaohongshu',
      defaultAspect: '9:16',
      isShortLink: host === 'xhslink.com',
      isDirectStream: false,
      workerHint: 'Hỗ trợ link video Xiaohongshu (Tiểu Hồng Thư) qua Cloud Worker.',
    };
  }

  if (host.includes('weibo.com') || host.includes('weibo.cn')) {
    return {
      platform: 'weibo',
      platformLabel: 'Weibo Video',
      defaultAspect: '16:9',
      isShortLink: false,
      isDirectStream: false,
      workerHint: 'Hỗ trợ link Weibo Video qua Cloud Worker (yt-dlp).',
    };
  }

  if (host.includes('ixigua.com') || host.includes('toutiao.com')) {
    return {
      platform: 'ixigua',
      platformLabel: 'Xigua Video',
      defaultAspect: '16:9',
      isShortLink: false,
      isDirectStream: false,
      workerHint: 'Hỗ trợ link Xigua Video qua Cloud Worker.',
    };
  }

  if (host.includes('sohu.com')) {
    return {
      platform: 'sohu',
      platformLabel: 'Sohu TV',
      defaultAspect: '16:9',
      isShortLink: false,
      isDirectStream: false,
      workerHint: 'Hỗ trợ lưu link Sohu TV vào hàng đợi cho Cloud Worker.',
    };
  }

  if (host.includes('miguvideo.com')) {
    return {
      platform: 'migu',
      platformLabel: 'Migu Video',
      defaultAspect: '16:9',
      isShortLink: false,
      isDirectStream: false,
      workerHint: 'Hỗ trợ lưu link Migu Video vào hàng đợi cho Cloud Worker.',
    };
  }

  return {
    platform: 'other',
    platformLabel: 'Trang phim Trung Quốc',
    defaultAspect: '16:9',
    isShortLink: false,
    isDirectStream: false,
    workerHint: 'Đã nhận diện đường dẫn hợp lệ. Cloud Worker sẽ thử kéo video bằng yt-dlp hoặc ffmpeg; nếu trang yêu cầu đăng nhập/DRM hãy tải MP4 rồi chọn "Tải từ máy".',
  };
}

function extractVideoId(url: URL, platform: ChinesePlatformId): {
  videoId: string | null;
  shortCode: string | null;
} {
  const path = url.pathname;
  if (platform === 'douyin') {
    if (url.hostname.toLowerCase() === 'v.douyin.com') {
      return { videoId: null, shortCode: path.split('/').filter(Boolean)[0] ?? null };
    }
    const m = path.match(/\/(?:video|note)\/(\d{10,25})/);
    const q = url.searchParams.get('modal_id') || url.searchParams.get('vid');
    return { videoId: m?.[1] || (q && /^\d{10,25}$/.test(q) ? q : null), shortCode: null };
  }

  if (platform === 'bilibili') {
    if (url.hostname.toLowerCase() === 'b23.tv') {
      return { videoId: null, shortCode: path.split('/').filter(Boolean)[0] ?? null };
    }
    const bv = path.match(/(BV[0-9A-Za-z]{8,14})/i);
    const av = path.match(/(av\d+)/i);
    const ep = path.match(/(ep\d+|ss\d+)/i);
    return { videoId: bv?.[1] || av?.[1] || ep?.[1] || null, shortCode: null };
  }

  if (platform === 'iqiyi') {
    const m = path.match(/\/(v_[0-9A-Za-z]+)\.html/i);
    return { videoId: m?.[1] || null, shortCode: null };
  }

  if (platform === 'youku') {
    const m = path.match(/id_([0-9A-Za-z=_-]+)\.html/i);
    return { videoId: m?.[1] || null, shortCode: null };
  }

  if (platform === 'qq') {
    const m = path.match(/\/([0-9A-Za-z]+)\.html$/i);
    return { videoId: m?.[1] || url.searchParams.get('vid') || null, shortCode: null };
  }

  if (platform === 'kuaishou') {
    if (url.hostname.toLowerCase() === 'v.kuaishou.com') {
      return { videoId: null, shortCode: path.split('/').filter(Boolean)[0] ?? null };
    }
    const m = path.match(/\/short-video\/([0-9A-Za-z_-]+)/i);
    return { videoId: m?.[1] || null, shortCode: null };
  }

  const lastSeg = path.split('/').filter(Boolean).pop() ?? null;
  return {
    videoId: lastSeg ? lastSeg.replace(/\.(html|htm|php|mp4|m3u8)$/i, '').slice(0, 24) : null,
    shortCode: null,
  };
}

export const SUPPORTED_CN_PLATFORMS = [
  'Douyin',
  'Bilibili',
  'Kuaishou',
  'iQIYI',
  'Youku',
  'Tencent Video',
  'MangoTV',
  'Xiaohongshu',
  'Weibo',
  'Link .MP4 / .M3U8',
];

export function parseChineseVideoInput(input: string): ParsedChineseVideoLink | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const match = trimmed.match(GENERIC_URL_REGEX);
  if (!match) return null;

  const cleanUrl = match[0].replace(/[),.;!?，。；！？]+$/, '');
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(cleanUrl);
  } catch {
    return null;
  }

  if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
    return null;
  }

  const meta = detectPlatform(parsedUrl);
  const { videoId, shortCode } = extractVideoId(parsedUrl, meta.platform);

  const textWithoutUrl = trimmed
    .replace(match[0], '')
    .replace(/^\s*[\d.]+\s*/, '')
    .replace(/复制打开抖音[，,]?\s*(?:看看)?/g, '')
    .replace(/【|】/g, ' ')
    .replace(/[#@]\S+/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  const cleanedCaption = textWithoutUrl
    .replace(/[a-zA-Z0-9/@._-]{10,}$/, '')
    .trim()
    .slice(0, 70);

  const fallbackLabel = videoId
    ? `${meta.platformLabel} #${videoId.slice(-8)}`
    : shortCode
    ? `${meta.platformLabel} ${shortCode}`
    : `Phim từ ${meta.platformLabel}`;

  return {
    rawInput: trimmed,
    cleanUrl,
    platform: meta.platform,
    platformLabel: meta.platformLabel,
    videoId,
    shortCode,
    isShortLink: meta.isShortLink,
    isDirectStream: meta.isDirectStream,
    defaultAspect: meta.defaultAspect,
    suggestedTitle: cleanedCaption.length >= 3 ? cleanedCaption : fallbackLabel,
    workerHint: meta.workerHint,
  };
}
