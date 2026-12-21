export type NavPage =
  | 'dashboard'
  | 'translate-new'
  | 'projects'
  | 'project-detail'
  | 'subtitle-editor'
  | 'voiceover'
  | 'history'
  | 'account'
  | 'admin';

export type JobStatus =
  | 'Pending'
  | 'Uploading'
  | 'Transcribing'
  | 'Translating'
  | 'Generating Voice'
  | 'Rendering'
  | 'Completed'
  | 'Failed';

export type FilmFormat = '9:16' | '16:9';
export type ExportAspect = 'original' | '9:16' | '16:9';
export type OutputMode = 'vietsub' | 'voiceover' | 'both';
export type SpeakerRole = 'male' | 'female' | 'narrator';
export type SubtitlePresetId = 'tv_drama' | 'historical' | 'tiktok' | 'cinema';
export type UserRole = 'user' | 'admin';
export type SourceType = 'upload' | 'douyin_url';

export interface DemoUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  storageUsedBytes: number;
  storageLimitBytes: number;
  jobsThisMonth: number;
  maxJobsPerMonth: number;
  createdAt: string;
  status: 'active' | 'restricted';
}

export interface SubtitleCue {
  id: string;
  index: number;
  startSec: number;
  endSec: number;
  chineseText: string;
  vietnameseText: string;
  voiceText?: string;
  speaker: SpeakerRole;
  characterName: string;
}

export interface SubtitleStyleConfig {
  presetId: SubtitlePresetId;
  fontFamily: string;
  fontSizePx: number;
  primaryColor: string;
  outlineColor: string;
  backgroundOpacity: number;
  verticalPosition: 'bottom' | 'lower-middle' | 'top';
  bold: boolean;
}

export type TtsProvider = 'edge' | 'gemini_lite' | 'gemini_drama';

export interface VoiceoverMixConfig {
  maleVoiceId: string;
  femaleVoiceId: string;
  narratorVoiceId: string;
  speechRate: number;
  voiceVolume: number;
  originalDialogueVolume: number;
  keepBackgroundMusic: boolean;
  autoTimeAlign: boolean;
  ttsProvider?: TtsProvider;
  voiceActingStyle?: string;
  clipStartSec?: number;
  clipEndSec?: number;
  partIndex?: number;
  totalParts?: number;
  voiceScriptOverrides?: Record<string, string>;
  voiceEmotionOverrides?: Record<string, string>;
}

export interface GlossaryTerm {
  id: string;
  chinese: string;
  vietnamese: string;
  category: 'Nhân vật' | 'Danh xưng' | 'Thuật ngữ' | 'Địa danh';
  note?: string;
}

export interface EpisodeJob {
  id: string;
  projectId: string;
  ownerId: string;
  episodeTitle: string;
  fileName: string;
  fileFormat: 'MP4' | 'MOV' | 'MKV';
  fileSizeBytes: number;
  durationSec: number;
  sourceAspect: FilmFormat;
  exportAspect: ExportAspect;
  verticalFillMode: 'crop' | 'blur';
  exportQuality: '720p' | '1080p';
  outputMode: OutputMode;
  status: JobStatus;
  progressPercent: number;
  errorMessage?: string;
  createdAt: string;
  updatedAt: string;
  previewImageUrl: string;
  localVideoUrl?: string;
  sourceType?: SourceType;
  sourceUrl?: string;
  inputStorageKey?: string;
  outputStorageKey?: string;
  clipStartSec?: number;
  clipEndSec?: number;
  partIndex?: number;
  totalParts?: number;
  cues: SubtitleCue[];
  subtitleStyle: SubtitleStyleConfig;
  voiceoverConfig: VoiceoverMixConfig;
}

export interface Project {
  id: string;
  ownerId: string;
  title: string;
  originalTitle: string;
  category: 'Phim ngắn Douyin (9:16)' | 'Phim bộ Trung Quốc (16:9)';
  format: FilmFormat;
  coverImageUrl: string;
  description: string;
  createdAt: string;
  glossary: GlossaryTerm[];
}
