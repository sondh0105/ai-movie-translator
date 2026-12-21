import {
  DemoUser,
  EpisodeJob,
  JobStatus,
  Project,
  SubtitleCue,
  SubtitlePresetId,
  SubtitleStyleConfig,
  VoiceoverMixConfig,
} from '../types/translator';

export const JOB_PIPELINE_STEPS: JobStatus[] = [
  'Pending',
  'Uploading',
  'Transcribing',
  'Translating',
  'Generating Voice',
  'Rendering',
  'Completed',
];

export const JOB_STATUS_LABELS: Record<JobStatus, string> = {
  Pending: 'Đang chờ hàng đợi',
  Uploading: 'Đang tải video lên',
  Transcribing: 'Nhận diện tiếng Trung',
  Translating: 'AI dịch tiếng Việt',
  'Generating Voice': 'Tạo giọng thuyết minh',
  Rendering: 'Đang xuất video MP4',
  Completed: 'Hoàn thành',
  Failed: 'Gặp lỗi xử lý',
};

export interface SubtitlePresetOption {
  id: SubtitlePresetId;
  name: string;
  description: string;
  style: SubtitleStyleConfig;
}

export const SUBTITLE_PRESETS: SubtitlePresetOption[] = [
  {
    id: 'tv_drama',
    name: 'Phụ đề phim truyền hình',
    description: 'Chữ trắng viền đen sắc nét, dễ đọc trên mọi khung cảnh.',
    style: {
      presetId: 'tv_drama',
      fontFamily: 'Plus Jakarta Sans',
      fontSizePx: 20,
      primaryColor: '#FFFFFF',
      outlineColor: '#000000',
      backgroundOpacity: 0.35,
      verticalPosition: 'bottom',
      bold: true,
    },
  },
  {
    id: 'historical',
    name: 'Phụ đề phim cổ trang',
    description: 'Tông vàng ngà trang nhã, phù hợp phim tiên hiệp & kiếm hiệp.',
    style: {
      presetId: 'historical',
      fontFamily: 'Georgia',
      fontSizePx: 21,
      primaryColor: '#FDE68A',
      outlineColor: '#1E1B4B',
      backgroundOpacity: 0.25,
      verticalPosition: 'bottom',
      bold: false,
    },
  },
  {
    id: 'tiktok',
    name: 'Phụ đề dễ đọc trên TikTok',
    description: 'Chữ lớn đậm, nền tối tương phản cao, tránh bị che bởi UI Douyin/TikTok.',
    style: {
      presetId: 'tiktok',
      fontFamily: 'Outfit',
      fontSizePx: 23,
      primaryColor: '#FACC15',
      outlineColor: '#090D16',
      backgroundOpacity: 0.78,
      verticalPosition: 'lower-middle',
      bold: true,
    },
  },
  {
    id: 'cinema',
    name: 'Phụ đề phong cách điện ảnh',
    description: 'Thanh mảnh, tinh tế, không nền hộp, tối ưu cho màn hình ngang 16:9.',
    style: {
      presetId: 'cinema',
      fontFamily: 'Plus Jakarta Sans',
      fontSizePx: 18,
      primaryColor: '#E2E8F0',
      outlineColor: '#020617',
      backgroundOpacity: 0,
      verticalPosition: 'bottom',
      bold: false,
    },
  },
];

export interface VoiceOption {
  id: string;
  name: string;
  role: 'male' | 'female' | 'narrator';
  provider: string;
  accent: string;
}

export interface VoiceEmotionPreset {
  id: string;
  label: string;
  promptStyle: string;
}

export const VOICE_EMOTION_PRESETS: VoiceEmotionPreset[] = [
  {
    id: 'auto',
    label: 'Tự nhiên theo cảnh phim',
    promptStyle: 'Natural, expressive Vietnamese movie dubbing actor, clear emotion and natural pauses',
  },
  {
    id: 'warm',
    label: 'Ấm áp, tình cảm (Ngôn tình)',
    promptStyle: 'Warm, gentle, tender romantic drama voice acting in Vietnamese with soft breathy pauses',
  },
  {
    id: 'dramatic',
    label: 'Kịch tính, cao trào',
    promptStyle: 'Dramatic, intense cinema voice actor delivering emotional emphasis and suspense in Vietnamese',
  },
  {
    id: 'sad',
    label: 'Buồn bã, nghẹn ngào',
    promptStyle: 'Soft, sorrowful, heartbroken movie dubbing tone in Vietnamese with slower emotional pacing',
  },
  {
    id: 'angry',
    label: 'Tức giận, quyết liệt',
    promptStyle: 'Firm, stern, angry confrontation voice acting in Vietnamese, powerful projection',
  },
  {
    id: 'whisper',
    label: 'Thì thầm, bí ẩn',
    promptStyle: 'Low, hushed, mysterious whispered movie voiceover in Vietnamese',
  },
  {
    id: 'excited',
    label: 'Vui tươi, hào hứng',
    promptStyle: 'Bright, cheerful, energetic Vietnamese dubbing performance',
  },
  {
    id: 'historical',
    label: 'Cổ trang trang nghiêm',
    promptStyle: 'Noble, dignified historical period drama voice acting in Vietnamese with resonant cadence',
  },
];

export const VIETNAMESE_VOICES: VoiceOption[] = [
  {
    id: 'gemini-Charon',
    name: 'Charon — Trầm sâu điện ảnh (Nam chính / Cổ trang)',
    role: 'male',
    provider: 'Gemini TTS',
    accent: 'Biểu cảm cao',
  },
  {
    id: 'gemini-Fenrir',
    name: 'Fenrir — Mạnh mẽ kịch tính (Tổng tài / Hành động)',
    role: 'male',
    provider: 'Gemini TTS',
    accent: 'Biểu cảm cao',
  },
  {
    id: 'gemini-Puck',
    name: 'Puck — Trẻ trung linh hoạt (Hiện đại / Hài hước)',
    role: 'male',
    provider: 'Gemini TTS',
    accent: 'Biểu cảm cao',
  },
  {
    id: 'vi-VN-NamMinhNeural',
    name: 'Nam Minh — Chuẩn rõ (Edge-TTS miễn phí)',
    role: 'male',
    provider: 'Edge-TTS',
    accent: 'Miền Bắc',
  },
  {
    id: 'vi-VN-QuocBao-Edge',
    name: 'Quốc Bảo — Trẻ trung (Edge-TTS miễn phí)',
    role: 'male',
    provider: 'Edge-TTS',
    accent: 'Miền Nam',
  },
  {
    id: 'gemini-Kore',
    name: 'Kore — Truyền cảm sâu lắng (Nữ chính / Ngôn tình)',
    role: 'female',
    provider: 'Gemini TTS',
    accent: 'Biểu cảm cao',
  },
  {
    id: 'gemini-Zephyr',
    name: 'Zephyr — Trong trẻo tự nhiên (Thanh xuân / Cổ trang)',
    role: 'female',
    provider: 'Gemini TTS',
    accent: 'Biểu cảm cao',
  },
  {
    id: 'vi-VN-HoaiMyNeural',
    name: 'Hoài My — Dịu dàng (Edge-TTS miễn phí)',
    role: 'female',
    provider: 'Edge-TTS',
    accent: 'Miền Bắc',
  },
  {
    id: 'vi-VN-ThanhThao-Edge',
    name: 'Thanh Thảo — Nhẹ nhàng (Edge-TTS miễn phí)',
    role: 'female',
    provider: 'Edge-TTS',
    accent: 'Miền Nam',
  },
  {
    id: 'gemini-Charon-Narrator',
    name: 'Charon — Thuyết minh điện ảnh trầm ấm',
    role: 'narrator',
    provider: 'Gemini TTS',
    accent: 'Biểu cảm cao',
  },
  {
    id: 'vi-VN-MinhTri-Narrator',
    name: 'Minh Trí — Rõ ràng (Edge-TTS miễn phí)',
    role: 'narrator',
    provider: 'Edge-TTS',
    accent: 'Chuẩn phim',
  },
];

export const DEFAULT_VOICEOVER_CONFIG: VoiceoverMixConfig = {
  maleVoiceId: 'gemini-Charon',
  femaleVoiceId: 'gemini-Kore',
  narratorVoiceId: 'gemini-Charon-Narrator',
  speechRate: 1.0,
  voiceVolume: 92,
  originalDialogueVolume: 18,
  keepBackgroundMusic: true,
  autoTimeAlign: true,
  ttsProvider: 'gemini_lite',
  voiceActingStyle: 'auto',
};

export const INITIAL_DEMO_USERS: DemoUser[] = [
  {
    id: 'user-demo-1',
    name: 'Nguyễn Minh Tuấn',
    email: 'tuan.creator@aimovietrans.vn',
    role: 'user',
    storageUsedBytes: 1_840_000_000,
    storageLimitBytes: 5_000_000_000,
    jobsThisMonth: 14,
    maxJobsPerMonth: 40,
    createdAt: '2026-11-18',
    status: 'active',
  },
  {
    id: 'admin-demo-1',
    name: 'Quản trị viên Hệ thống',
    email: 'admin@aimovietrans.vn',
    role: 'admin',
    storageUsedBytes: 620_000_000,
    storageLimitBytes: 10_000_000_000,
    jobsThisMonth: 8,
    maxJobsPerMonth: 200,
    createdAt: '2026-11-01',
    status: 'active',
  },
  {
    id: 'user-demo-2',
    name: 'Trần Lan Anh (Team Douyin)',
    email: 'lananh.shorts@gmail.com',
    role: 'user',
    storageUsedBytes: 2_310_000_000,
    storageLimitBytes: 5_000_000_000,
    jobsThisMonth: 29,
    maxJobsPerMonth: 40,
    createdAt: '2026-12-02',
    status: 'active',
  },
];

export const INITIAL_PROJECTS: Project[] = [
  {
    id: 'proj-shanghai-rain',
    ownerId: 'user-demo-1',
    title: 'Dưới Cơn Mưa Thượng Hải',
    originalTitle: '上海夜雨',
    category: 'Phim ngắn Douyin (9:16)',
    format: '9:16',
    coverImageUrl: '/src/assets/images/drama_vertical_preview_1797249166059.jpg',
    description: 'Series phim ngắn ngôn tình đô thị dọc 9:16 tối ưu cho TikTok & YouTube Shorts.',
    createdAt: '2026-12-10',
    glossary: [
      { id: 'g-1', chinese: '陆承风', vietnamese: 'Lục Thừa Phong', category: 'Nhân vật' },
      { id: 'g-2', chinese: '苏晚晴', vietnamese: 'Tô Vãn Tình', category: 'Nhân vật' },
      { id: 'g-3', chinese: '陆总', vietnamese: 'Lục tổng', category: 'Danh xưng' },
      { id: 'g-4', chinese: '外滩', vietnamese: 'Bến Thượng Hải', category: 'Địa danh' },
    ],
  },
  {
    id: 'proj-wuxia-blade',
    ownerId: 'user-demo-1',
    title: 'Thương Lan Quyết: Kiếm Ảnh',
    originalTitle: '苍兰剑影',
    category: 'Phim bộ Trung Quốc (16:9)',
    format: '16:9',
    coverImageUrl: '/src/assets/images/wuxia_series_poster_1797249165173.jpg',
    description: 'Phim bộ cổ trang võ hiệp màn hình ngang 16:9, yêu cầu giữ chuẩn danh xưng môn phái.',
    createdAt: '2026-12-06',
    glossary: [
      { id: 'g-5', chinese: '师兄', vietnamese: 'Sư huynh', category: 'Danh xưng' },
      { id: 'g-6', chinese: '青云宗', vietnamese: 'Thanh Vân Tông', category: 'Địa danh' },
      { id: 'g-7', chinese: '内力', vietnamese: 'Nội lực', category: 'Thuật ngữ' },
      { id: 'g-8', chinese: '沈清秋', vietnamese: 'Thẩm Thanh Thu', category: 'Nhân vật' },
    ],
  },
  {
    id: 'proj-ceo-88',
    ownerId: 'user-demo-1',
    title: 'Tổng Tài Ở Tầng 88',
    originalTitle: '第88层的秘密',
    category: 'Phim ngắn Douyin (9:16)',
    format: '9:16',
    coverImageUrl: '/src/assets/images/ceo_short_drama_1797249166252.jpg',
    description: 'Phim ngắn thương trường kịch tính 9:16, nhịp thoại nhanh, cần thuyết minh tách vai Nam/Nữ.',
    createdAt: '2026-12-13',
    glossary: [
      { id: 'g-9', chinese: '顾氏集团', vietnamese: 'Tập đoàn Cố thị', category: 'Địa danh' },
      { id: 'g-10', chinese: '顾寒川', vietnamese: 'Cố Hàn Xuyên', category: 'Nhân vật' },
    ],
  },
];

export const INITIAL_JOBS: EpisodeJob[] = [
  {
    id: 'job-ep-1',
    projectId: 'proj-shanghai-rain',
    ownerId: 'user-demo-1',
    episodeTitle: 'Tập 01 — Cuộc gặp lại dưới ô mưa',
    fileName: 'thuong_hai_tap_01_raw.mp4',
    fileFormat: 'MP4',
    fileSizeBytes: 68_400_000,
    durationSec: 134,
    sourceAspect: '9:16',
    exportAspect: '9:16',
    verticalFillMode: 'crop',
    exportQuality: '1080p',
    outputMode: 'both',
    status: 'Completed',
    progressPercent: 100,
    createdAt: '2026-12-14 09:15',
    updatedAt: '2026-12-14 09:22',
    previewImageUrl: '/src/assets/images/drama_vertical_preview_1797249166059.jpg',
    subtitleStyle: SUBTITLE_PRESETS[2].style,
    voiceoverConfig: DEFAULT_VOICEOVER_CONFIG,
    cues: [
      {
        id: 'cue-1',
        index: 1,
        startSec: 0.5,
        endSec: 4.2,
        chineseText: '三年了，外滩的雨还是下得这么突然。',
        vietnameseText: 'Ba năm rồi, mưa ở Bến Thượng Hải vẫn bất chợt như ngày nào.',
        speaker: 'narrator',
        characterName: 'Dẫn chuyện',
      },
      {
        id: 'cue-2',
        index: 2,
        startSec: 4.5,
        endSec: 8.6,
        chineseText: '苏晚晴，你为什么连一把伞都不带就跑出来？',
        vietnameseText: 'Tô Vãn Tình, sao em chạy ra ngoài mà đến cái ô cũng không mang theo?',
        speaker: 'male',
        characterName: 'Lục Thừa Phong',
      },
      {
        id: 'cue-3',
        index: 3,
        startSec: 9.0,
        endSec: 13.4,
        chineseText: '陆总，我们早就没关系了，不用您费心。',
        vietnameseText: 'Lục tổng, chúng ta sớm đã không còn quan hệ gì rồi, không phiền anh bận tâm.',
        speaker: 'female',
        characterName: 'Tô Vãn Tình',
      },
      {
        id: 'cue-4',
        index: 4,
        startSec: 13.8,
        endSec: 18.2,
        chineseText: '没关系？这三年我一直在找你，你难道真不知道？',
        vietnameseText: 'Không còn quan hệ? Suốt ba năm qua anh luôn tìm em, lẽ nào em thật sự không biết?',
        speaker: 'male',
        characterName: 'Lục Thừa Phong',
      },
      {
        id: 'cue-5',
        index: 5,
        startSec: 18.6,
        endSec: 23.0,
        chineseText: '当年的误会，今晚我一定要亲口向你解释清楚。',
        vietnameseText: 'Hiểu lầm năm xưa, tối nay anh nhất định phải tự mình giải thích rõ với em.',
        speaker: 'male',
        characterName: 'Lục Thừa Phong',
      },
    ],
  },
  {
    id: 'job-ep-2',
    projectId: 'proj-wuxia-blade',
    ownerId: 'user-demo-1',
    episodeTitle: 'Tập 12 — Quyết chiến Thanh Vân Đình',
    fileName: 'thuong_lan_ep12_1080p.mkv',
    fileFormat: 'MKV',
    fileSizeBytes: 542_000_000,
    durationSec: 2580,
    sourceAspect: '16:9',
    exportAspect: '16:9',
    verticalFillMode: 'crop',
    exportQuality: '1080p',
    outputMode: 'vietsub',
    status: 'Completed',
    progressPercent: 100,
    createdAt: '2026-12-13 19:40',
    updatedAt: '2026-12-13 20:05',
    previewImageUrl: '/src/assets/images/wuxia_series_poster_1797249165173.jpg',
    subtitleStyle: SUBTITLE_PRESETS[1].style,
    voiceoverConfig: DEFAULT_VOICEOVER_CONFIG,
    cues: [
      {
        id: 'cue-w1',
        index: 1,
        startSec: 1.0,
        endSec: 5.5,
        chineseText: '师兄，青云宗的结界快撑不住了！',
        vietnameseText: 'Sư huynh, kết giới của Thanh Vân Tông sắp không trụ nổi nữa rồi!',
        speaker: 'female',
        characterName: 'Đệ tử Thanh Vân',
      },
      {
        id: 'cue-w2',
        index: 2,
        startSec: 6.0,
        endSec: 11.2,
        chineseText: '沈清秋，只要我还有一口气在，绝不让魔族踏入山门半步。',
        vietnameseText: 'Thẩm Thanh Thu, chỉ cần ta còn một hơi thở, tuyệt đối không để ma tộc bước vào sơn môn nửa bước.',
        speaker: 'male',
        characterName: 'Sư huynh',
      },
      {
        id: 'cue-w3',
        index: 3,
        startSec: 11.8,
        endSec: 16.5,
        chineseText: '你内力已耗损七成，强行出剑只会伤及经脉！',
        vietnameseText: 'Nội lực của huynh đã tiêu hao bảy phần, cưỡng ép xuất kiếm chỉ làm tổn thương kinh mạch thôi!',
        speaker: 'female',
        characterName: 'Thẩm Thanh Thu',
      },
    ],
  },
  {
    id: 'job-ep-3',
    projectId: 'proj-ceo-88',
    ownerId: 'user-demo-1',
    episodeTitle: 'Tập 03 — Bản hợp đồng lúc nửa đêm',
    fileName: 'ceo_tang88_ep03.mov',
    fileFormat: 'MOV',
    fileSizeBytes: 84_200_000,
    durationSec: 168,
    sourceAspect: '9:16',
    exportAspect: '9:16',
    verticalFillMode: 'blur',
    exportQuality: '1080p',
    outputMode: 'both',
    status: 'Translating',
    progressPercent: 58,
    createdAt: '2026-12-14 14:10',
    updatedAt: '2026-12-14 14:12',
    previewImageUrl: '/src/assets/images/ceo_short_drama_1797249166252.jpg',
    subtitleStyle: SUBTITLE_PRESETS[2].style,
    voiceoverConfig: DEFAULT_VOICEOVER_CONFIG,
    cues: [
      {
        id: 'cue-c1',
        index: 1,
        startSec: 0.8,
        endSec: 4.8,
        chineseText: '这份收购协议，明天上午九点前必须送到顾寒川桌上。',
        vietnameseText: 'Bản hợp đồng thu mua này, trước chín giờ sáng mai phải đặt lên bàn của Cố Hàn Xuyên.',
        speaker: 'female',
        characterName: 'Thư ký Lâm',
      },
      {
        id: 'cue-c2',
        index: 2,
        startSec: 5.2,
        endSec: 9.6,
        chineseText: '不用等明天了，顾氏集团的底牌我早就看穿了。',
        vietnameseText: 'Không cần đợi đến ngày mai đâu, quân bài tẩy của Tập đoàn Cố thị tôi đã nhìn thấu từ lâu rồi.',
        speaker: 'male',
        characterName: 'Cố Hàn Xuyên',
      },
    ],
  },
  {
    id: 'job-ep-4',
    projectId: 'proj-shanghai-rain',
    ownerId: 'user-demo-1',
    episodeTitle: 'Tập 02 — Chiếc nhẫn bị đánh rơi',
    fileName: 'thuong_hai_tap_02.mp4',
    fileFormat: 'MP4',
    fileSizeBytes: 71_900_000,
    durationSec: 145,
    sourceAspect: '9:16',
    exportAspect: '9:16',
    verticalFillMode: 'crop',
    exportQuality: '720p',
    outputMode: 'voiceover',
    status: 'Failed',
    progressPercent: 35,
    errorMessage: 'File âm thanh vượt giới hạn 25 MB trên Groq Free Tier — cần tách đoạn trước khi nhận diện.',
    createdAt: '2026-12-12 21:04',
    updatedAt: '2026-12-12 21:07',
    previewImageUrl: '/src/assets/images/drama_vertical_preview_1797249166059.jpg',
    subtitleStyle: SUBTITLE_PRESETS[0].style,
    voiceoverConfig: DEFAULT_VOICEOVER_CONFIG,
    cues: [
      {
        id: 'cue-f1',
        index: 1,
        startSec: 1.0,
        endSec: 5.0,
        chineseText: '这枚戒指你留了三年，为什么现在才还给我？',
        vietnameseText: 'Chiếc nhẫn này em giữ suốt ba năm, sao bây giờ mới trả lại cho anh?',
        speaker: 'male',
        characterName: 'Lục Thừa Phong',
      },
    ],
  },
];

export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  const value = bytes / Math.pow(1024, i);
  return `${value.toFixed(i >= 2 ? 1 : 0)} ${units[i]}`;
}

export function formatDuration(totalSec: number): string {
  const sec = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function formatTimecodeSRT(sec: number): string {
  const totalMs = Math.round(Math.max(0, sec) * 1000);
  const h = Math.floor(totalMs / 3_600_000);
  const m = Math.floor((totalMs % 3_600_000) / 60_000);
  const s = Math.floor((totalMs % 60_000) / 1000);
  const ms = totalMs % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export function formatTimecodeASS(sec: number): string {
  const totalCs = Math.round(Math.max(0, sec) * 100);
  const h = Math.floor(totalCs / 360_000);
  const m = Math.floor((totalCs % 360_000) / 6_000);
  const s = Math.floor((totalCs % 6_000) / 100);
  const cs = totalCs % 100;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function escapeAssText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}')
    .replace(/\r?\n/g, '\\N');
}

function hexToAssBGR(hex: string): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return '&H00FFFFFF';
  const r = clean.slice(0, 2);
  const g = clean.slice(2, 4);
  const b = clean.slice(4, 6);
  return `&H00${b}${g}${r}`.toUpperCase();
}

export function generateSRT(cues: SubtitleCue[]): string {
  return [...cues]
    .sort((a, b) => a.startSec - b.startSec)
    .map(
      (cue, idx) =>
        `${idx + 1}\n${formatTimecodeSRT(cue.startSec)} --> ${formatTimecodeSRT(cue.endSec)}\n${cue.vietnameseText.trim()}`
    )
    .join('\n\n');
}

export function generateASS(
  cues: SubtitleCue[],
  style: SubtitleStyleConfig,
  title: string,
  aspect: '9:16' | '16:9' = '9:16'
): string {
  const isLandscape = aspect === '16:9';
  const playResX = isLandscape ? 1920 : 1080;
  const playResY = isLandscape ? 1080 : 1920;
  const alignment = style.verticalPosition === 'top' ? 8 : 2;
  const marginV =
    style.verticalPosition === 'lower-middle'
      ? isLandscape
        ? 110
        : 220
      : isLandscape
      ? 48
      : 72;
  const primary = hexToAssBGR(style.primaryColor);
  const outline = hexToAssBGR(style.outlineColor);

  const header = `[Script Info]
Title: ${title.replace(/\r?\n/g, ' ')}
ScriptType: v4.00+
PlayResX: ${playResX}
PlayResY: ${playResY}
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,${style.fontFamily},${style.fontSizePx * 2},${primary},&H000000FF,${outline},&H80000000,${style.bold ? -1 : 0},0,0,0,100,100,0,0,1,2.5,1,${alignment},40,40,${marginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text`;

  const lines = [...cues]
    .sort((a, b) => a.startSec - b.startSec)
    .map(
      (cue) =>
        `Dialogue: 0,${formatTimecodeASS(cue.startSec)},${formatTimecodeASS(cue.endSec)},Default,${(cue.characterName || '').replace(/,/g, ' ')},0,0,0,,${escapeAssText(cue.vietnameseText)}`
    );

  return `${header}\n${lines.join('\n')}\n`;
}

export function generateVoiceScriptTXT(cues: SubtitleCue[], title: string): string {
  const roleLabel: Record<SubtitleCue['speaker'], string> = {
    male: 'Giọng Nam',
    female: 'Giọng Nữ',
    narrator: 'Dẫn chuyện',
  };
  const header = `KỊCH BẢN THUYẾT MINH (VOICEOVER)\nTập phim: ${title}\nSố câu: ${cues.length}\n${'─'.repeat(48)}`;
  const body = [...cues]
    .sort((a, b) => a.startSec - b.startSec)
    .map((cue, idx) => {
      const spoken = (cue.voiceText ?? cue.vietnameseText).trim();
      const speakerInfo = cue.characterName
        ? `${roleLabel[cue.speaker]} · ${cue.characterName}`
        : roleLabel[cue.speaker];
      return `[${String(idx + 1).padStart(2, '0')}] ${formatTimecodeSRT(cue.startSec)} --> ${formatTimecodeSRT(cue.endSec)} (${speakerInfo})\n${spoken}`;
    })
    .join('\n\n');
  return `${header}\n\n${body}\n`;
}

export function downloadTextFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
