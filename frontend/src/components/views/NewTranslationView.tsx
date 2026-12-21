import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  Download,
  FileVideo,
  Film,
  Link2,
  Loader2,
  Mic,
  Play,
  Plus,
  RefreshCw,
  Scissors,
  Search,
  Sparkles,
  Square,
  Subtitles,
  Trash2,
  UploadCloud,
  Volume2,
  Wand2,
} from 'lucide-react';
import {
  DEFAULT_VOICEOVER_CONFIG,
  SUBTITLE_PRESETS,
  VIETNAMESE_VOICES,
  VOICE_EMOTION_PRESETS,
  downloadTextFile,
  formatBytes,
  formatDuration,
  generateASS,
  generateSRT,
  generateVoiceScriptTXT,
} from '../../data/demoData';
import { isSupabaseConfigured } from '../../lib/supabase';
import {
  MAX_PART_DURATION_SEC,
  extractAudioChunksFromFile,
} from '../../services/audioExtractor';
import {
  getProtectedDownloadUrl,
  importDouyinLink,
  inspectDouyinLink,
  isBackendConfigured,
  markUploadComplete,
  requestPresignedUpload,
  requestRenderJob,
  synthesizeExpressiveVoicePreview,
  transcribeAudioChunk,
  transcribeJobFromStorage,
  translateJobSubtitles,
  uploadFileDirectToStorage,
} from '../../services/backendApi';
import {
  ParsedChineseVideoLink,
  SUPPORTED_CN_PLATFORMS,
  parseChineseVideoInput,
} from '../../services/chineseVideoParser';
import {
  dbCreateJobWithCues,
  dbCreateProjectDetailed,
  dbUpdateJobCues,
  dbUpdateJobFields,
} from '../../services/supabaseDb';
import {
  EpisodeJob,
  ExportAspect,
  FilmFormat,
  OutputMode,
  Project,
  SpeakerRole,
  SubtitleCue,
  SubtitleStyleConfig,
  TtsProvider,
  VoiceoverMixConfig,
} from '../../types/translator';

interface NewTranslationViewProps {
  projects: Project[];
  jobs: EpisodeJob[];
  ownerId: string;
  onCreateJob: (
    job: EpisodeJob,
    newProjectTitle?: string,
    newFormat?: FilmFormat
  ) => Promise<void> | void;
  onProjectCreated?: (project: Project) => void;
  onUpdateCues?: (jobId: string, cues: SubtitleCue[]) => void;
  onApplyAiCues?: (jobId: string, cues: SubtitleCue[]) => void;
  onUpdateVoiceConfig?: (jobId: string, config: VoiceoverMixConfig) => void;
  onUpdateStyle?: (jobId: string, style: SubtitleStyleConfig) => void;
  onUpdateExportSettings?: (
    jobId: string,
    exportAspect: ExportAspect,
    verticalFillMode: 'crop' | 'blur'
  ) => void;
  onJobStatusChanged?: (jobId: string, status: EpisodeJob['status']) => void;
  onOpenSubtitleEditor?: (jobId: string) => void;
}

type SourceTab = 'upload' | 'cn_link';
type StudioTab = 'subtitle' | 'voice' | 'preview';

const SPEAKER_LABELS: Record<SpeakerRole, string> = {
  male: 'Nam',
  female: 'Nữ',
  narrator: 'Dẫn chuyện',
};

function getFileFormat(name: string): 'MP4' | 'MOV' | 'MKV' {
  const lower = name.toLowerCase();
  if (lower.endsWith('.mov')) return 'MOV';
  if (lower.endsWith('.mkv')) return 'MKV';
  return 'MP4';
}

function isPlayableDirectVideo(url?: string): boolean {
  if (!url) return false;
  return /\.(mp4|mov|webm)(\?|$)/i.test(url);
}

function formatSecShort(sec: number): string {
  const clamped = Math.max(0, sec);
  const m = Math.floor(clamped / 60);
  const s = Math.floor(clamped % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const NewTranslationView: React.FC<NewTranslationViewProps> = ({
  projects,
  jobs,
  ownerId,
  onCreateJob,
  onProjectCreated,
  onUpdateCues,
  onApplyAiCues,
  onUpdateVoiceConfig,
  onUpdateStyle,
  onUpdateExportSettings,
  onJobStatusChanged,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const attachJobFileInputRef = useRef<HTMLInputElement | null>(null);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const speechQueueAbortRef = useRef(false);

  // Source & project setup state
  const [sourceTab, setSourceTab] = useState<SourceTab>('upload');
  const [file, setFile] = useState<File | null>(null);
  const [localVideoUrl, setLocalVideoUrl] = useState<string | null>(null);
  const [videoDurationSec, setVideoDurationSec] = useState<number>(0);
  const [detectedAspect, setDetectedAspect] = useState<FilmFormat>('9:16');
  const [dragActive, setDragActive] = useState(false);

  const [linkInput, setLinkInput] = useState('');
  const [linkAspect, setLinkAspect] = useState<FilmFormat>('16:9');
  const [linkDurationInput, setLinkDurationInput] = useState<number>(0);
  const [linkInspecting, setLinkInspecting] = useState(false);
  const [linkInspectMsg, setLinkInspectMsg] = useState<string | null>(null);
  const [linkInspectMeta, setLinkInspectMeta] = useState<{
    title?: string;
    author?: string;
    durationSec?: number;
    coverUrl?: string;
    note?: string;
  } | null>(null);

  const [projectMode, setProjectMode] = useState<'existing' | 'new'>(
    projects.length > 0 ? 'existing' : 'new'
  );
  const [selectedProjectId, setSelectedProjectId] = useState(
    projects[0]?.id ?? ''
  );
  const [newProjectTitle, setNewProjectTitle] = useState('');
  const [episodeTitle, setEpisodeTitle] = useState('');
  const [outputMode, setOutputMode] = useState<OutputMode>('voiceover');
  const [exportAspect, setExportAspect] = useState<ExportAspect>('original');
  const [verticalFillMode, setVerticalFillMode] = useState<'crop' | 'blur'>(
    'blur'
  );
  const [exportQuality, setExportQuality] = useState<'720p' | '1080p'>('720p');
  const [rightsConfirmed, setRightsConfirmed] = useState(false);

  // Submission / pipeline feedback
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [uploadPercent, setUploadPercent] = useState(0);
  const [createdParts, setCreatedParts] = useState<
    Array<{ id: string; title: string; partIndex: number; totalParts: number }>
  >([]);
  const [translatingPartId, setTranslatingPartId] = useState<string | null>(null);

  // Studio editing state (Voiceover-first; subtitles tucked away for later)
  const [activeStudioJobId, setActiveStudioJobId] = useState<string>('');
  const [studioTab, setStudioTab] = useState<StudioTab>('preview');
  const [showSubtitlesOnPreview, setShowSubtitlesOnPreview] = useState(false);
  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [replaceScope, setReplaceScope] = useState<'subtitle' | 'voice' | 'both'>(
    'both'
  );
  const [replaceFeedback, setReplaceFeedback] = useState<string | null>(null);

  // Preview & voice audition state
  const [remotePreviewUrl, setRemotePreviewUrl] = useState<string | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [speakingCueId, setSpeakingCueId] = useState<string | null>(null);
  const [playingAllSpeech, setPlayingAllSpeech] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [renderNotice, setRenderNotice] = useState<string | null>(null);
  const [downloadingMp4, setDownloadingMp4] = useState(false);
  const [availableVoices, setAvailableVoices] = useState<SpeechSynthesisVoice[]>(
    []
  );
  const [selectedBrowserVoiceUri, setSelectedBrowserVoiceUri] = useState('');
  const [autoSpeakOnPreview, setAutoSpeakOnPreview] = useState(true);
  const [ttsHintMsg, setTtsHintMsg] = useState<string | null>(null);
  const [autoPlayBlocked, setAutoPlayBlocked] = useState(false);
  const lastSpokenPreviewCueRef = useRef<string | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const ttsAudioCacheRef = useRef<Record<string, string>>({});
  const ttsInFlightRef = useRef<Set<string>>(new Set());
  const pendingAutoPlayRef = useRef(false);

  // Keep project selection synced
  useEffect(() => {
    if (projects.length === 0) {
      setProjectMode('new');
      return;
    }
    if (!projects.some((p) => p.id === selectedProjectId)) {
      setSelectedProjectId(projects[0].id);
    }
  }, [projects, selectedProjectId]);

  // Auto-select newest job with cues or newest job
  useEffect(() => {
    if (activeStudioJobId && jobs.some((j) => j.id === activeStudioJobId)) {
      return;
    }
    if (createdParts.length > 0 && jobs.some((j) => j.id === createdParts[0].id)) {
      setActiveStudioJobId(createdParts[0].id);
      return;
    }
    if (jobs.length > 0) {
      const withCues = jobs.find((j) => j.cues.length > 0);
      setActiveStudioJobId((withCues ?? jobs[0]).id);
    }
  }, [jobs, createdParts, activeStudioJobId]);

  // Load browser speech voices for instant Vietnamese audition
  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const loadVoices = () => {
      setAvailableVoices(window.speechSynthesis.getVoices());
    };
    loadVoices();
    window.speechSynthesis.addEventListener('voiceschanged', loadVoices);
    return () => {
      window.speechSynthesis.removeEventListener('voiceschanged', loadVoices);
      window.speechSynthesis.cancel();
    };
  }, []);

  // Revoke object URL on unmount / change
  useEffect(() => {
    return () => {
      if (localVideoUrl) URL.revokeObjectURL(localVideoUrl);
    };
  }, [localVideoUrl]);

  const parsedLink: ParsedChineseVideoLink | null = useMemo(
    () => parseChineseVideoInput(linkInput),
    [linkInput]
  );

  // Auto-adjust aspect ratio when user pastes a new platform link
  useEffect(() => {
    if (!parsedLink) return;
    setLinkAspect(parsedLink.defaultAspect);
    if (!episodeTitle.trim()) {
      setEpisodeTitle(parsedLink.suggestedTitle);
    }
    setLinkInspectMeta(null);
    setLinkInspectMsg(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parsedLink?.cleanUrl]);

  const activeJob = useMemo(
    () => jobs.find((j) => j.id === activeStudioJobId) ?? jobs[0] ?? null,
    [jobs, activeStudioJobId]
  );

  const activeProject = useMemo(
    () =>
      activeJob
        ? projects.find((p) => p.id === activeJob.projectId) ?? null
        : null,
    [projects, activeJob]
  );

  const splitPartCount = useMemo(() => {
    if (sourceTab === 'upload') {
      if (!videoDurationSec) return 1;
      return Math.max(1, Math.ceil(videoDurationSec / MAX_PART_DURATION_SEC));
    }
    const dur = linkInspectMeta?.durationSec || linkDurationInput || 0;
    if (!dur) return 1;
    return Math.max(1, Math.ceil(dur / MAX_PART_DURATION_SEC));
  }, [sourceTab, videoDurationSec, linkInspectMeta, linkDurationInput]);

  // Resolve preview video source
  useEffect(() => {
    setRemotePreviewUrl(null);
    setCurrentTimeSec(0);
    if (!activeJob) return;
    if (activeJob.localVideoUrl) return;
    if (isPlayableDirectVideo(activeJob.sourceUrl)) {
      setRemotePreviewUrl(activeJob.sourceUrl ?? null);
      return;
    }
    if (
      !activeJob.inputStorageKey ||
      !isBackendConfigured ||
      activeJob.id.startsWith('job-')
    ) {
      return;
    }
    let cancelled = false;
    setLoadingPreview(true);
    void getProtectedDownloadUrl(activeJob.id, 'input')
      .then((url) => {
        if (!cancelled) setRemotePreviewUrl(url);
      })
      .catch(() => {
        // Ignore preview fetch errors; poster fallback remains visible
      })
      .finally(() => {
        if (!cancelled) setLoadingPreview(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeJob?.id, activeJob?.inputStorageKey, activeJob?.localVideoUrl, activeJob?.sourceUrl]);

  const effectiveVideoUrl =
    activeJob?.localVideoUrl || remotePreviewUrl || null;

  const activeCue = useMemo(() => {
    if (!activeJob || activeJob.cues.length === 0) return null;
    return (
      activeJob.cues.find(
        (c) => currentTimeSec >= c.startSec && currentTimeSec <= c.endSec
      ) ?? activeJob.cues[0]
    );
  }, [activeJob, currentTimeSec]);

  const separateVoiceCount = useMemo(() => {
    if (!activeJob) return 0;
    return activeJob.cues.filter(
      (c) =>
        c.voiceText !== undefined &&
        c.voiceText.trim() !== c.vietnameseText.trim()
    ).length;
  }, [activeJob]);

  const handleFileChosen = (picked: File) => {
    setErrorMsg(null);
    setStatusNote(null);
    const extOk = /\.(mp4|mov|mkv)$/i.test(picked.name);
    if (!extOk) {
      setErrorMsg('Vui lòng chọn file video định dạng MP4, MOV hoặc MKV.');
      return;
    }
    if (picked.size > 500 * 1024 * 1024) {
      setErrorMsg('Dung lượng file vượt quá giới hạn 500 MB.');
      return;
    }
    if (localVideoUrl) URL.revokeObjectURL(localVideoUrl);
    const url = URL.createObjectURL(picked);
    setFile(picked);
    setLocalVideoUrl(url);
    setEpisodeTitle(picked.name.replace(/\.(mp4|mov|mkv)$/i, ''));

    const probe = document.createElement('video');
    probe.preload = 'metadata';
    probe.src = url;
    probe.onloadedmetadata = () => {
      const dur = Number.isFinite(probe.duration) ? probe.duration : 0;
      setVideoDurationSec(Math.round(dur));
      setDetectedAspect(
        probe.videoWidth >= probe.videoHeight ? '16:9' : '9:16'
      );
    };
  };

  const handleInspectLink = async () => {
    if (!parsedLink) {
      setErrorMsg('Hãy dán link hợp lệ từ trang phim Trung Quốc (http/https).');
      return;
    }
    setErrorMsg(null);
    setLinkInspectMsg(null);
    setLinkInspectMeta(null);

    if (parsedLink.platform === 'douyin' && isBackendConfigured) {
      setLinkInspecting(true);
      try {
        const res = await inspectDouyinLink(parsedLink.cleanUrl);
        setLinkInspectMeta({
          title: res.title,
          author: res.author,
          durationSec: res.durationSec,
          coverUrl: res.coverUrl,
          note: res.note,
        });
        if (res.title) setEpisodeTitle(res.title);
        if (res.durationSec) setLinkDurationInput(Math.round(res.durationSec));
        setLinkInspectMsg(
          res.note || 'Đã kiểm tra link Douyin thành công từ máy chủ.'
        );
      } catch (err) {
        setLinkInspectMsg(
          err instanceof Error
            ? `Không lấy được thông tin tự động (${err.message}). Bạn vẫn có thể tạo tác vụ để Cloud Worker xử lý.`
            : 'Bạn vẫn có thể lưu link để Cloud Worker xử lý.'
        );
      } finally {
        setLinkInspecting(false);
      }
      return;
    }

    setLinkInspectMsg(
      `Đã nhận diện ${parsedLink.platformLabel}${
        parsedLink.videoId
          ? ` (ID: ${parsedLink.videoId})`
          : parsedLink.shortCode
          ? ` (Mã rút gọn: ${parsedLink.shortCode})`
          : ''
      }. ${parsedLink.workerHint}`
    );
  };

  const translateSegmentsInBatches = async (
    targetJobId: string,
    projectId: string,
    segments: Array<{ startSec: number; endSec: number; chineseText: string }>,
    glossary: Array<{ chinese: string; vietnamese: string; category: 'Nhân vật' | 'Danh xưng' | 'Thuật ngữ' | 'Địa danh' }>
  ): Promise<SubtitleCue[]> => {
    const cleanSegments = segments.map((s) => ({
      ...s,
      chineseText: s.chineseText.replace(/"/g, "'").trim(),
    }));
    const BATCH_SIZE = 18;
    const merged: SubtitleCue[] = [];

    const translateSlice = async (
      slice: Array<{ startSec: number; endSec: number; chineseText: string }>
    ): Promise<SubtitleCue[]> => {
      try {
        const res = await translateJobSubtitles({
          jobId: targetJobId,
          projectId,
          cues: slice,
          glossary,
        });
        return res.cues;
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (slice.length > 1 && /json|position|expected|syntax/i.test(msg)) {
          const mid = Math.ceil(slice.length / 2);
          const left = await translateSlice(slice.slice(0, mid));
          const right = await translateSlice(slice.slice(mid));
          return [...left, ...right];
        }
        throw err;
      }
    };

    for (let i = 0; i < cleanSegments.length; i += BATCH_SIZE) {
      const slice = cleanSegments.slice(i, i + BATCH_SIZE);
      setStatusNote(
        `Gemini AI đang dịch câu ${i + 1}–${Math.min(
          i + slice.length,
          cleanSegments.length
        )} / ${cleanSegments.length}...`
      );
      const batchCues = await translateSlice(slice);
      merged.push(...batchCues);
    }

    const finalCues: SubtitleCue[] = merged.map((cue, idx) => ({
      ...cue,
      id: cue.id || `cue-${targetJobId}-${idx + 1}`,
      index: idx + 1,
    }));

    if (
      isSupabaseConfigured &&
      ownerId &&
      !targetJobId.startsWith('job-') &&
      finalCues.length > 0
    ) {
      await dbUpdateJobCues(targetJobId, ownerId, finalCues);
      await dbUpdateJobFields(targetJobId, {
        status: 'Completed',
        progress_percent: 100,
        error_message: null,
      });
    }

    return finalCues;
  };

  const runAiForJob = async (
    targetJobId: string,
    projectId: string,
    sourceFile: File,
    range?: { startSec?: number; endSec?: number }
  ): Promise<SubtitleCue[]> => {
    const projectObj = projects.find((p) => p.id === projectId);
    const glossary =
      projectObj?.glossary.map((g) => ({
        chinese: g.chinese,
        vietnamese: g.vietnamese,
        category: g.category,
      })) ?? [];

    const chunks = await extractAudioChunksFromFile(
      sourceFile,
      (msg) => setStatusNote(msg),
      range
    );

    const allSegments: Array<{
      startSec: number;
      endSec: number;
      chineseText: string;
    }> = [];

    for (const chunk of chunks) {
      setStatusNote(
        `AI Whisper đang nghe tiếng Trung (phần ${chunk.partIndex}/${chunks.length})...`
      );
      const res = await transcribeAudioChunk(
        targetJobId,
        chunk.blob,
        chunk.fileName,
        chunk.offsetSec
      );
      allSegments.push(...res.segments);
    }

    if (allSegments.length === 0) {
      throw new Error('AI không nghe thấy lời thoại tiếng Trung trong đoạn này.');
    }

    return translateSegmentsInBatches(
      targetJobId,
      projectId,
      allSegments,
      glossary
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusNote(null);

    if (sourceTab === 'upload' && !file) {
      setErrorMsg('Vui lòng chọn file video MP4/MOV/MKV từ máy tính.');
      return;
    }
    if (sourceTab === 'cn_link' && !parsedLink) {
      setErrorMsg(
        'Vui lòng dán đường dẫn hợp lệ từ trang chiếu phim Trung Quốc (Douyin, Bilibili, iQIYI, Youku, Tencent Video, link MP4/M3U8...).'
      );
      return;
    }
    if (projectMode === 'new' && !newProjectTitle.trim()) {
      setErrorMsg('Vui lòng nhập tên dự án phim mới.');
      return;
    }
    if (!episodeTitle.trim()) {
      setErrorMsg('Vui lòng nhập tên tập phim hoặc video.');
      return;
    }
    if (!rightsConfirmed) {
      setErrorMsg(
        'Vui lòng xác nhận bạn có quyền hợp pháp để dịch và xử lý video này.'
      );
      return;
    }

    setSubmitting(true);
    setUploadPercent(0);
    setCreatedParts([]);

    try {
      const sourceAspect: FilmFormat =
        sourceTab === 'upload' ? detectedAspect : linkAspect;
      let targetProjectId = selectedProjectId;
      let createdProjectTitle: string | undefined;

      // Ensure project exists in Supabase if creating new
      if (projectMode === 'new') {
        createdProjectTitle = newProjectTitle.trim();
        if (isSupabaseConfigured) {
          const { project, errorMessage } = await dbCreateProjectDetailed(
            ownerId,
            createdProjectTitle,
            '',
            sourceAspect,
            sourceTab === 'cn_link' && parsedLink
              ? `Dự án nhập từ ${parsedLink.platformLabel}.`
              : 'Dự án dịch phim tách riêng phụ đề & giọng đọc.'
          );
          if (!project) {
            throw new Error(errorMessage || 'Không tạo được dự án trên Supabase.');
          }
          targetProjectId = project.id;
          onProjectCreated?.(project);
        } else {
          targetProjectId = `proj-${Date.now()}`;
        }
      }

      const defaultStyle =
        sourceAspect === '9:16'
          ? SUBTITLE_PRESETS[2].style
          : SUBTITLE_PRESETS[0].style;
      const baseTitle = episodeTitle.trim();
      const totalDuration =
        sourceTab === 'upload'
          ? videoDurationSec
          : Math.round(linkInspectMeta?.durationSec || linkDurationInput || 0);
      const totalParts =
        totalDuration > MAX_PART_DURATION_SEC
          ? Math.ceil(totalDuration / MAX_PART_DURATION_SEC)
          : 1;

      const partsMeta = Array.from({ length: totalParts }, (_, idx) => {
        const startSec = idx * MAX_PART_DURATION_SEC;
        const endSec =
          totalDuration > 0
            ? Math.min(totalDuration, (idx + 1) * MAX_PART_DURATION_SEC)
            : 0;
        const partNum = idx + 1;
        return {
          partIndex: partNum,
          totalParts,
          clipStartSec: startSec,
          clipEndSec: endSec,
          durationSec: endSec > startSec ? endSec - startSec : totalDuration,
          title:
            totalParts > 1
              ? `${baseTitle} - Phần ${String(partNum).padStart(2, '0')}/${totalParts}`
              : baseTitle,
        };
      });

      const createdSummary: Array<{
        id: string;
        title: string;
        partIndex: number;
        totalParts: number;
      }> = [];

      if (sourceTab === 'upload' && file) {
        const fileFmt = getFileFormat(file.name);
        let sharedStorageKey: string | undefined;
        let firstJobId = '';

        for (let i = 0; i < partsMeta.length; i += 1) {
          const part = partsMeta[i];
          const voConfig: VoiceoverMixConfig = {
            ...DEFAULT_VOICEOVER_CONFIG,
            clipStartSec: part.clipStartSec,
            clipEndSec: part.clipEndSec,
            partIndex: part.partIndex,
            totalParts: part.totalParts,
          };

          let jobId = `job-${Date.now()}-${i}`;
          let status: EpisodeJob['status'] = 'Pending';
          let progress = 0;

          if (i === 0 && isBackendConfigured && isSupabaseConfigured) {
            setStatusNote('Đang tạo link upload bảo mật lên Backblaze B2...');
            const presign = await requestPresignedUpload({
              projectId: targetProjectId,
              episodeTitle: part.title,
              fileName: file.name,
              fileFormat: fileFmt,
              fileSizeBytes: file.size,
              durationSec: part.durationSec || totalDuration || 60,
              sourceAspect,
              exportAspect,
              verticalFillMode,
              exportQuality,
              outputMode,
              subtitleStyle: defaultStyle,
              voiceoverConfig: voConfig,
            });
            jobId = presign.jobId;
            sharedStorageKey = presign.storageKey;
            setStatusNote('Đang tải video gốc lên Backblaze B2...');
            await uploadFileDirectToStorage(presign.uploadUrl, file, (pct) =>
              setUploadPercent(pct)
            );
            await markUploadComplete(jobId);
            status = 'Pending';
            progress = 100;
          } else if (isSupabaseConfigured) {
            const tempJob: EpisodeJob = {
              id: jobId,
              projectId: targetProjectId,
              ownerId,
              episodeTitle: part.title,
              fileName: file.name,
              fileFormat: fileFmt,
              fileSizeBytes: file.size,
              durationSec: part.durationSec || 60,
              sourceAspect,
              exportAspect,
              verticalFillMode,
              exportQuality,
              outputMode,
              status: 'Pending',
              progressPercent: 0,
              createdAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
              updatedAt: 'Vừa tạo',
              previewImageUrl:
                sourceAspect === '16:9'
                  ? '/src/assets/images/wuxia_series_poster_1797249165173.jpg'
                  : '/src/assets/images/drama_vertical_preview_1797249166059.jpg',
              inputStorageKey: sharedStorageKey,
              clipStartSec: part.clipStartSec,
              clipEndSec: part.clipEndSec,
              partIndex: part.partIndex,
              totalParts: part.totalParts,
              cues: [],
              subtitleStyle: defaultStyle,
              voiceoverConfig: voConfig,
            };
            const dbId = await dbCreateJobWithCues(tempJob);
            if (dbId) jobId = dbId;
          }

          if (i === 0) firstJobId = jobId;

          const newJob: EpisodeJob = {
            id: jobId,
            projectId: targetProjectId,
            ownerId,
            episodeTitle: part.title,
            fileName: file.name,
            fileFormat: fileFmt,
            fileSizeBytes: file.size,
            durationSec: part.durationSec || 60,
            sourceAspect,
            exportAspect,
            verticalFillMode,
            exportQuality,
            outputMode,
            status,
            progressPercent: progress,
            createdAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
            updatedAt: 'Vừa tạo',
            previewImageUrl:
              sourceAspect === '16:9'
                ? '/src/assets/images/wuxia_series_poster_1797249165173.jpg'
                : '/src/assets/images/drama_vertical_preview_1797249166059.jpg',
            localVideoUrl: localVideoUrl ?? undefined,
            sourceType: 'upload',
            inputStorageKey: sharedStorageKey,
            clipStartSec: part.clipStartSec,
            clipEndSec: part.clipEndSec,
            partIndex: part.partIndex,
            totalParts: part.totalParts,
            cues: [],
            subtitleStyle: defaultStyle,
            voiceoverConfig: voConfig,
          };

          await onCreateJob(
            newJob,
            i === 0 && !isSupabaseConfigured ? createdProjectTitle : undefined,
            sourceAspect
          );
          createdSummary.push({
            id: jobId,
            title: part.title,
            partIndex: part.partIndex,
            totalParts: part.totalParts,
          });
        }

        setCreatedParts(createdSummary);
        setActiveStudioJobId(firstJobId);

        // Immediately run real AI transcription + translation for Part 01
        if (isBackendConfigured && isSupabaseConfigured && firstJobId) {
          try {
            const firstPart = partsMeta[0];
            const aiCues = await runAiForJob(
              firstJobId,
              targetProjectId,
              file,
              firstPart.clipEndSec > firstPart.clipStartSec
                ? { startSec: firstPart.clipStartSec, endSec: firstPart.clipEndSec }
                : undefined
            );
            onApplyAiCues?.(firstJobId, aiCues);
            setAutoSpeakOnPreview(true);
            pendingAutoPlayRef.current = true;
            setStudioTab('preview');
            setStatusNote(
              totalParts > 1
                ? `Đã tự tách thành ${totalParts} phần (3 phút/phần), dịch xong Phần 01 (${aiCues.length} câu) và mở phát trực tiếp trên phim!`
                : `Đã dịch xong ${aiCues.length} câu thoại và đang phát kèm phụ đề + giọng đọc ngay trên video!`
            );
          } catch (aiErr) {
            setErrorMsg(
              aiErr instanceof Error
                ? `Đã lưu video thành công nhưng bước AI báo lỗi: ${aiErr.message}`
                : 'Đã lưu video nhưng bước AI chưa hoàn tất.'
            );
          }
        } else {
          setStatusNote(
            totalParts > 1
              ? `Đã tạo ${totalParts} phần (mỗi phần tối đa 3 phút).`
              : 'Đã tạo tác vụ dịch phim thành công.'
          );
        }
      } else if (sourceTab === 'cn_link' && parsedLink) {
        for (let i = 0; i < partsMeta.length; i += 1) {
          const part = partsMeta[i];
          const voConfig: VoiceoverMixConfig = {
            ...DEFAULT_VOICEOVER_CONFIG,
            clipStartSec: part.clipStartSec,
            clipEndSec: part.clipEndSec,
            partIndex: part.partIndex,
            totalParts: part.totalParts,
          };

          let jobId = `job-${Date.now()}-${i}`;
          let fileName = `${parsedLink.platformLabel}_${
            parsedLink.videoId || parsedLink.shortCode || 'link'
          }.mp4`;
          let serverNote: string | undefined;

          if (
            i === 0 &&
            parsedLink.platform === 'douyin' &&
            isBackendConfigured &&
            isSupabaseConfigured
          ) {
            setStatusNote('Đang gửi link Douyin lên máy chủ...');
            const imported = await importDouyinLink({
              projectId: targetProjectId,
              episodeTitle: part.title,
              douyinUrl: parsedLink.cleanUrl,
              durationSec: part.durationSec || totalDuration || 60,
              exportAspect,
              verticalFillMode,
              exportQuality,
              outputMode,
              subtitleStyle: defaultStyle,
              voiceoverConfig: voConfig,
            });
            jobId = imported.jobId;
            fileName = imported.fileName;
            serverNote = imported.note;
          } else if (isSupabaseConfigured) {
            setStatusNote(
              `Đang lưu link ${parsedLink.platformLabel} (phần ${part.partIndex}/${part.totalParts})...`
            );
            const tempJob: EpisodeJob = {
              id: jobId,
              projectId: targetProjectId,
              ownerId,
              episodeTitle: part.title,
              fileName,
              fileFormat: 'MP4',
              fileSizeBytes: 0,
              durationSec: part.durationSec || 180,
              sourceAspect,
              exportAspect,
              verticalFillMode,
              exportQuality,
              outputMode,
              status: 'Pending',
              progressPercent: 0,
              createdAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
              updatedAt: 'Vừa tạo',
              previewImageUrl:
                sourceAspect === '16:9'
                  ? '/src/assets/images/wuxia_series_poster_1797249165173.jpg'
                  : '/src/assets/images/drama_vertical_preview_1797249166059.jpg',
              sourceType: 'douyin_url',
              sourceUrl: parsedLink.cleanUrl,
              clipStartSec: part.clipStartSec,
              clipEndSec: part.clipEndSec,
              partIndex: part.partIndex,
              totalParts: part.totalParts,
              cues: [],
              subtitleStyle: defaultStyle,
              voiceoverConfig: voConfig,
            };
            const dbId = await dbCreateJobWithCues(tempJob);
            if (dbId) jobId = dbId;
          }

          const newJob: EpisodeJob = {
            id: jobId,
            projectId: targetProjectId,
            ownerId,
            episodeTitle: part.title,
            fileName,
            fileFormat: 'MP4',
            fileSizeBytes: 0,
            durationSec: part.durationSec || 180,
            sourceAspect,
            exportAspect,
            verticalFillMode,
            exportQuality,
            outputMode,
            status: 'Pending',
            progressPercent: 0,
            createdAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
            updatedAt: 'Vừa tạo',
            previewImageUrl:
              sourceAspect === '16:9'
                ? '/src/assets/images/wuxia_series_poster_1797249165173.jpg'
                : '/src/assets/images/drama_vertical_preview_1797249166059.jpg',
            sourceType: 'douyin_url',
            sourceUrl: parsedLink.cleanUrl,
            clipStartSec: part.clipStartSec,
            clipEndSec: part.clipEndSec,
            partIndex: part.partIndex,
            totalParts: part.totalParts,
            cues: [],
            subtitleStyle: defaultStyle,
            voiceoverConfig: voConfig,
          };

          await onCreateJob(
            newJob,
            i === 0 && !isSupabaseConfigured ? createdProjectTitle : undefined,
            sourceAspect
          );
          createdSummary.push({
            id: jobId,
            title: part.title,
            partIndex: part.partIndex,
            totalParts: part.totalParts,
          });
          if (serverNote) setStatusNote(serverNote);
        }

        setCreatedParts(createdSummary);
        if (createdSummary[0]) setActiveStudioJobId(createdSummary[0].id);
        setStatusNote(
          `Đã lưu link từ ${parsedLink.platformLabel}${
            totalParts > 1 ? ` và chia thành ${totalParts} phần (3 phút/phần)` : ''
          }. ${parsedLink.workerHint}`
        );
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Không thể khởi tạo tác vụ dịch phim.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleTranslatePart = async (partJob: EpisodeJob) => {
    setErrorMsg(null);
    if (!isBackendConfigured) {
      setErrorMsg('Cần cấu hình Backend API để chạy AI nhận diện và dịch.');
      return;
    }
    setTranslatingPartId(partJob.id);
    try {
      let cues: SubtitleCue[];
      if (file) {
        cues = await runAiForJob(
          partJob.id,
          partJob.projectId,
          file,
          partJob.clipEndSec && partJob.clipEndSec > (partJob.clipStartSec ?? 0)
            ? { startSec: partJob.clipStartSec ?? 0, endSec: partJob.clipEndSec }
            : undefined
        );
      } else if (partJob.inputStorageKey) {
        setStatusNote('AI đang tách âm thanh trực tiếp từ Backblaze B2...');
        const trans = await transcribeJobFromStorage(partJob.id);
        const proj = projects.find((p) => p.id === partJob.projectId);
        cues = await translateSegmentsInBatches(
          partJob.id,
          partJob.projectId,
          trans.segments,
          proj?.glossary.map((g) => ({
            chinese: g.chinese,
            vietnamese: g.vietnamese,
            category: g.category,
          })) ?? []
        );
      } else {
        throw new Error(
          'Chưa có file video nguồn để tách âm thanh. Nếu đây là link phim Trung Quốc, hãy bấm "Xuất MP4 + Thuyết minh" ở tab Xem trước để Cloud Worker xử lý.'
        );
      }
      onApplyAiCues?.(partJob.id, cues);
      setActiveStudioJobId(partJob.id);
      setAutoSpeakOnPreview(true);
      pendingAutoPlayRef.current = true;
      setStudioTab('preview');
      setStatusNote(
        `Đã dịch xong ${partJob.episodeTitle} (${cues.length} câu thoại) và đang mở phát trực tiếp trên phim.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Lỗi khi dịch phần này.'
      );
    } finally {
      setTranslatingPartId(null);
    }
  };

  const handleAttachFileAndTranslate = async (picked: File) => {
    if (!activeJob) return;
    setErrorMsg(null);
    setStatusNote(null);
    if (!/\.(mp4|mov|mkv)$/i.test(picked.name)) {
      setErrorMsg('Vui lòng chọn file video định dạng MP4, MOV hoặc MKV.');
      return;
    }
    if (!isBackendConfigured) {
      setErrorMsg('Cần cấu hình Backend API để chạy AI nhận diện và dịch.');
      return;
    }
    handleFileChosen(picked);
    setTranslatingPartId(activeJob.id);
    try {
      const cues = await runAiForJob(
        activeJob.id,
        activeJob.projectId,
        picked,
        activeJob.clipEndSec && activeJob.clipEndSec > (activeJob.clipStartSec ?? 0)
          ? { startSec: activeJob.clipStartSec ?? 0, endSec: activeJob.clipEndSec }
          : undefined
      );
      onApplyAiCues?.(activeJob.id, cues);
      setAutoSpeakOnPreview(true);
      pendingAutoPlayRef.current = true;
      setStudioTab('preview');
      setStatusNote(
        `Đã tách & dịch xong ${cues.length} câu thoại cho "${activeJob.episodeTitle}" và đang mở phát kèm giọng đọc.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Lỗi khi tách và dịch file video.'
      );
    } finally {
      setTranslatingPartId(null);
    }
  };

  // --- Cue editing helpers (separated Subtitle vs Voiceover) ---
  const commitVoiceOverrides = (
    job: EpisodeJob,
    nextCues: SubtitleCue[]
  ) => {
    const overrides: Record<string, string> = {};
    nextCues.forEach((cue, idx) => {
      if (
        cue.voiceText !== undefined &&
        cue.voiceText.trim() !== cue.vietnameseText.trim()
      ) {
        overrides[cue.id] = cue.voiceText;
        overrides[String(idx + 1)] = cue.voiceText;
      }
    });
    const nextConfig: VoiceoverMixConfig = {
      ...job.voiceoverConfig,
      voiceScriptOverrides: overrides,
    };
    onUpdateVoiceConfig?.(job.id, nextConfig);
  };

  const handleSubtitleChange = (
    cueId: string,
    patch: Partial<Pick<SubtitleCue, 'chineseText' | 'vietnameseText' | 'startSec' | 'endSec'>>
  ) => {
    if (!activeJob) return;
    const nextCues = activeJob.cues.map((c) =>
      c.id === cueId ? { ...c, ...patch } : c
    );
    onUpdateCues?.(activeJob.id, nextCues);
  };

  const handleVoiceCueChange = (
    cueId: string,
    patch: Partial<Pick<SubtitleCue, 'voiceText' | 'speaker' | 'characterName'>>
  ) => {
    if (!activeJob) return;
    const nextCues = activeJob.cues.map((c) =>
      c.id === cueId ? { ...c, ...patch } : c
    );
    onUpdateCues?.(activeJob.id, nextCues);
    if ('voiceText' in patch) {
      commitVoiceOverrides(activeJob, nextCues);
    }
  };

  const handleResetVoiceToSubtitle = (cueId: string) => {
    if (!activeJob) return;
    const nextCues = activeJob.cues.map((c) =>
      c.id === cueId ? { ...c, voiceText: undefined } : c
    );
    onUpdateCues?.(activeJob.id, nextCues);
    commitVoiceOverrides(activeJob, nextCues);
  };

  const handleCopyAllSubtitlesToVoice = () => {
    if (!activeJob) return;
    const nextCues = activeJob.cues.map((c) => ({ ...c, voiceText: undefined }));
    onUpdateCues?.(activeJob.id, nextCues);
    commitVoiceOverrides(activeJob, nextCues);
    setStatusNote('Đã đồng bộ lại toàn bộ lời đọc giọng theo chữ phụ đề.');
  };

  const handleAddCue = () => {
    if (!activeJob) return;
    const last = activeJob.cues[activeJob.cues.length - 1];
    const startSec = last ? Number((last.endSec + 0.5).toFixed(1)) : 0;
    const newCue: SubtitleCue = {
      id: `cue-${Date.now()}`,
      index: activeJob.cues.length + 1,
      startSec,
      endSec: Number((startSec + 3).toFixed(1)),
      chineseText: '',
      vietnameseText: 'Lời thoại mới...',
      speaker: 'male',
      characterName: '',
    };
    onUpdateCues?.(activeJob.id, [...activeJob.cues, newCue]);
  };

  const handleDeleteCue = (cueId: string) => {
    if (!activeJob) return;
    const nextCues = activeJob.cues
      .filter((c) => c.id !== cueId)
      .map((c, idx) => ({ ...c, index: idx + 1 }));
    onUpdateCues?.(activeJob.id, nextCues);
    commitVoiceOverrides(activeJob, nextCues);
  };

  const handleBulkReplace = () => {
    if (!activeJob || !findText) return;
    let count = 0;
    const nextCues = activeJob.cues.map((c) => {
      let nextSub = c.vietnameseText;
      let nextVoice = c.voiceText;
      if (
        (replaceScope === 'subtitle' || replaceScope === 'both') &&
        nextSub.includes(findText)
      ) {
        count += nextSub.split(findText).length - 1;
        nextSub = nextSub.split(findText).join(replaceText);
      }
      if (
        (replaceScope === 'voice' || replaceScope === 'both') &&
        (nextVoice !== undefined
          ? nextVoice.includes(findText)
          : replaceScope === 'voice' && c.vietnameseText.includes(findText))
      ) {
        const base = nextVoice ?? c.vietnameseText;
        count += base.split(findText).length - 1;
        nextVoice = base.split(findText).join(replaceText);
      }
      return {
        ...c,
        vietnameseText: nextSub,
        ...(nextVoice !== undefined ? { voiceText: nextVoice } : {}),
      };
    });
    onUpdateCues?.(activeJob.id, nextCues);
    if (replaceScope === 'voice' || replaceScope === 'both') {
      commitVoiceOverrides(activeJob, nextCues);
    }
    setReplaceFeedback(
      count > 0
        ? `Đã thay thế ${count} vị trí.`
        : `Không tìm thấy "${findText}".`
    );
  };

  // --- Speech audition helpers ---
  const stopSpeech = () => {
    speechQueueAbortRef.current = true;
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
      previewAudioRef.current.currentTime = 0;
      previewAudioRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingCueId(null);
    setPlayingAllSpeech(false);
  };

  const vietnameseBrowserVoices = useMemo(
    () =>
      availableVoices.filter(
        (v) =>
          /^vi([-_]|$)/i.test(v.lang) || /vietnam|tiếng việt/i.test(v.name)
      ),
    [availableVoices]
  );

  const speakCueBrowser = (cue: SubtitleCue, onEnd?: () => void) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setErrorMsg('Trình duyệt không hỗ trợ nghe thử giọng đọc.');
      onEnd?.();
      return;
    }
    const text = (cue.voiceText ?? cue.vietnameseText).trim();
    if (!text) {
      onEnd?.();
      return;
    }
    const utter = new SpeechSynthesisUtterance(text);
    const chosenVoice =
      (selectedBrowserVoiceUri
        ? availableVoices.find((v) => v.voiceURI === selectedBrowserVoiceUri)
        : null) ??
      vietnameseBrowserVoices[0] ??
      null;
    if (chosenVoice) {
      utter.voice = chosenVoice;
      utter.lang = chosenVoice.lang;
    } else {
      utter.lang = 'vi-VN';
    }
    const rate = activeJob?.voiceoverConfig.speechRate ?? 1.0;
    utter.rate = Math.min(1.6, Math.max(0.7, rate));
    utter.pitch =
      cue.speaker === 'female' ? 1.15 : cue.speaker === 'male' ? 0.9 : 1.0;
    utter.onstart = () => setSpeakingCueId(cue.id);
    utter.onend = () => {
      setSpeakingCueId(null);
      onEnd?.();
    };
    utter.onerror = () => {
      setSpeakingCueId(null);
      onEnd?.();
    };
    window.speechSynthesis.speak(utter);
  };

  const speakCue = (cue: SubtitleCue, onEnd?: () => void) => {
    const text = (cue.voiceText ?? cue.vietnameseText).trim();
    if (!text || !activeJob) {
      onEnd?.();
      return;
    }
    const provider = activeJob.voiceoverConfig.ttsProvider ?? 'gemini_lite';
    if (provider !== 'edge' && isBackendConfigured) {
      const voiceId =
        cue.speaker === 'female'
          ? activeJob.voiceoverConfig.femaleVoiceId
          : cue.speaker === 'narrator'
          ? activeJob.voiceoverConfig.narratorVoiceId
          : activeJob.voiceoverConfig.maleVoiceId;
      const overrides = activeJob.voiceoverConfig.voiceEmotionOverrides ?? {};
      const emotionId =
        overrides[cue.id] ??
        overrides[String(cue.index)] ??
        activeJob.voiceoverConfig.voiceActingStyle ??
        'auto';
      const emotionPreset =
        VOICE_EMOTION_PRESETS.find((e) => e.id === emotionId) ??
        VOICE_EMOTION_PRESETS[0];
      const cacheKey = `${provider}|${voiceId}|${emotionId}|${text}`;
      const playDataUrl = (dataUrl: string) => {
        if (speechQueueAbortRef.current) {
          onEnd?.();
          return;
        }
        const audio = new Audio(dataUrl);
        audio.playbackRate = Math.min(
          1.4,
          Math.max(0.75, activeJob.voiceoverConfig.speechRate ?? 1.0)
        );
        previewAudioRef.current = audio;
        setSpeakingCueId(cue.id);
        audio.onended = () => {
          previewAudioRef.current = null;
          setSpeakingCueId(null);
          onEnd?.();
        };
        audio.onerror = () => {
          previewAudioRef.current = null;
          setSpeakingCueId(null);
          speakCueBrowser(cue, onEnd);
        };
        void audio.play().catch(() => {
          previewAudioRef.current = null;
          setSpeakingCueId(null);
          speakCueBrowser(cue, onEnd);
        });
      };

      const cached = ttsAudioCacheRef.current[cacheKey];
      if (cached) {
        setTtsHintMsg(null);
        playDataUrl(cached);
        return;
      }

      setSpeakingCueId(cue.id);
      void synthesizeExpressiveVoicePreview({
        text,
        voiceId,
        style: emotionPreset.promptStyle,
        provider,
        speaker: cue.speaker,
      })
        .then((res) => {
          const dataUrl = `data:${res.mimeType || 'audio/wav'};base64,${res.audioBase64}`;
          ttsAudioCacheRef.current[cacheKey] = dataUrl;
          setTtsHintMsg(null);
          playDataUrl(dataUrl);
        })
        .catch((err) => {
          setTtsHintMsg(
            err instanceof Error
              ? `${err.message} — đang phát tạm bằng giọng trình duyệt.`
              : 'Chưa bật API giọng đọc truyền cảm trên máy chủ — đang phát tạm bằng giọng trình duyệt.'
          );
          speakCueBrowser(cue, onEnd);
        });
      return;
    }

    speakCueBrowser(cue, onEnd);
  };

  const prefetchCueTts = (cue: SubtitleCue) => {
    if (!activeJob || !isBackendConfigured) return;
    const provider = activeJob.voiceoverConfig.ttsProvider ?? 'gemini_lite';
    if (provider === 'edge') return;
    const text = (cue.voiceText ?? cue.vietnameseText).trim();
    if (!text) return;
    const voiceId =
      cue.speaker === 'female'
        ? activeJob.voiceoverConfig.femaleVoiceId
        : cue.speaker === 'narrator'
        ? activeJob.voiceoverConfig.narratorVoiceId
        : activeJob.voiceoverConfig.maleVoiceId;
    const overrides = activeJob.voiceoverConfig.voiceEmotionOverrides ?? {};
    const emotionId =
      overrides[cue.id] ??
      overrides[String(cue.index)] ??
      activeJob.voiceoverConfig.voiceActingStyle ??
      'auto';
    const emotionPreset =
      VOICE_EMOTION_PRESETS.find((e) => e.id === emotionId) ??
      VOICE_EMOTION_PRESETS[0];
    const cacheKey = `${provider}|${voiceId}|${emotionId}|${text}`;
    if (ttsAudioCacheRef.current[cacheKey] || ttsInFlightRef.current.has(cacheKey)) {
      return;
    }
    ttsInFlightRef.current.add(cacheKey);
    void synthesizeExpressiveVoicePreview({
      text,
      voiceId,
      style: emotionPreset.promptStyle,
      provider,
      speaker: cue.speaker,
    })
      .then((res) => {
        ttsAudioCacheRef.current[cacheKey] = `data:${res.mimeType || 'audio/wav'};base64,${res.audioBase64}`;
      })
      .catch(() => {
        // Silent prefetch failure; live playback handles fallback
      })
      .finally(() => {
        ttsInFlightRef.current.delete(cacheKey);
      });
  };

  const startWatchWithDubbing = () => {
    if (!activeJob) return;
    setAutoSpeakOnPreview(true);
    setAutoPlayBlocked(false);
    lastSpokenPreviewCueRef.current = null;
    stopSpeech();
    setStudioTab('preview');
    pendingAutoPlayRef.current = true;
    const videoEl = previewVideoRef.current;
    if (videoEl) {
      videoEl.volume = Math.max(
        0.05,
        Math.min(1, (activeJob.voiceoverConfig.originalDialogueVolume ?? 18) / 100)
      );
      if (activeJob.clipStartSec && videoEl.currentTime < activeJob.clipStartSec) {
        videoEl.currentTime = activeJob.clipStartSec;
      }
      pendingAutoPlayRef.current = false;
      activeJob.cues.slice(0, 2).forEach(prefetchCueTts);
      void videoEl.play().catch(() => {
        setAutoPlayBlocked(true);
      });
    }
  };

  // Trigger autoplay once preview <video> finishes mounting after AI translation
  useEffect(() => {
    if (studioTab !== 'preview' || !pendingAutoPlayRef.current || !activeJob) {
      return;
    }
    const videoEl = previewVideoRef.current;
    if (!videoEl || !effectiveVideoUrl) return;
    pendingAutoPlayRef.current = false;
    setAutoPlayBlocked(false);
    lastSpokenPreviewCueRef.current = null;
    videoEl.volume = Math.max(
      0.05,
      Math.min(1, (activeJob.voiceoverConfig.originalDialogueVolume ?? 18) / 100)
    );
    if (activeJob.clipStartSec && videoEl.currentTime < activeJob.clipStartSec) {
      videoEl.currentTime = activeJob.clipStartSec;
    }
    activeJob.cues.slice(0, 2).forEach(prefetchCueTts);
    void videoEl.play().catch(() => {
      setAutoPlayBlocked(true);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [studioTab, effectiveVideoUrl, activeJob?.id, activeJob?.cues.length]);

  const handlePreviewSingleCue = (cue: SubtitleCue) => {
    stopSpeech();
    speechQueueAbortRef.current = false;
    speakCue(cue);
  };

  const handlePlayAllSpeech = () => {
    if (!activeJob || activeJob.cues.length === 0) return;
    stopSpeech();
    speechQueueAbortRef.current = false;
    setPlayingAllSpeech(true);
    const sorted = [...activeJob.cues].sort((a, b) => a.startSec - b.startSec);
    let idx = 0;
    const next = () => {
      if (speechQueueAbortRef.current || idx >= sorted.length) {
        setPlayingAllSpeech(false);
        setSpeakingCueId(null);
        return;
      }
      const cue = sorted[idx];
      idx += 1;
      speakCue(cue, next);
    };
    next();
  };

  // --- Cloud render & download ---
  const handleRenderMp4 = async () => {
    if (!activeJob) return;
    setRenderNotice(null);
    if (!isBackendConfigured || activeJob.id.startsWith('job-')) {
      setRenderNotice(
        'Bản demo nội bộ chỉ hỗ trợ tải file .SRT / .ASS / .TXT. Kết nối Backend & GitHub Render Worker để xuất MP4.'
      );
      return;
    }
    setRendering(true);
    try {
      const res = await requestRenderJob(activeJob.id);
      onJobStatusChanged?.(activeJob.id, 'Rendering');
      setRenderNotice(res.message);
    } catch (err) {
      setRenderNotice(
        err instanceof Error ? err.message : 'Không gửi được yêu cầu xuất MP4.'
      );
    } finally {
      setRendering(false);
    }
  };

  const handleDownloadOutput = async () => {
    if (!activeJob) return;
    setDownloadingMp4(true);
    try {
      const url = await getProtectedDownloadUrl(activeJob.id, 'output');
      const a = document.createElement('a');
      a.href = url;
      a.download = `${activeJob.episodeTitle}.mp4`;
      a.click();
    } catch (err) {
      setRenderNotice(
        err instanceof Error
          ? err.message
          : 'Chưa có file MP4 thành phẩm trên kho lưu trữ.'
      );
    } finally {
      setDownloadingMp4(false);
    }
  };

  const handleExportSRT = () => {
    if (!activeJob) return;
    downloadTextFile(
      `${activeJob.episodeTitle}.srt`,
      generateSRT(activeJob.cues)
    );
  };

  const handleExportASS = () => {
    if (!activeJob) return;
    const aspect: '9:16' | '16:9' =
      activeJob.exportAspect === 'original'
        ? activeJob.sourceAspect
        : activeJob.exportAspect;
    downloadTextFile(
      `${activeJob.episodeTitle}.ass`,
      generateASS(
        activeJob.cues,
        activeJob.subtitleStyle,
        activeJob.episodeTitle,
        aspect
      )
    );
  };

  const handleExportVoiceTXT = () => {
    if (!activeJob) return;
    downloadTextFile(
      `${activeJob.episodeTitle}_kich_ban_thuyet_minh.txt`,
      generateVoiceScriptTXT(activeJob.cues, activeJob.episodeTitle)
    );
  };

  const previewAspectClass =
    activeJob &&
    (activeJob.exportAspect === '9:16' ||
      (activeJob.exportAspect === 'original' &&
        activeJob.sourceAspect === '9:16'))
      ? 'aspect-[9/16] max-w-[320px] mx-auto'
      : 'aspect-video w-full';

  return (
    <div className="space-y-8">
      {/* Page header */}
      <div className="space-y-2">
        <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-slate-50">
          Dịch phim
        </h1>
        <p className="text-sm text-slate-400 max-w-2xl">
          Đưa video phim lên (tự cắt mỗi phần tối đa 3 phút nếu dài hơn) — hệ thống tự
          nghe tiếng Trung, dịch sang tiếng Việt và <strong>đọc thuyết minh trực tiếp
          trên phim</strong>. Phần chỉnh sửa phụ đề chữ được giữ gọn để dùng sau khi cần.
        </p>
      </div>

      {/* Form: Add video or Chinese streaming link */}
      <form
        onSubmit={handleSubmit}
        className="bg-[#0D1224] border border-slate-800/90 rounded-2xl p-5 sm:p-6 space-y-6"
      >
        {/* Source mode switcher */}
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-800/80 pb-4">
          <button
            type="button"
            onClick={() => {
              setSourceTab('upload');
              setErrorMsg(null);
            }}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
              sourceTab === 'upload'
                ? 'bg-blue-600 text-white'
                : 'bg-slate-900/70 text-slate-300 hover:bg-slate-800 border border-slate-800'
            }`}
          >
            <UploadCloud className="h-4 w-4" />
            <span>Tải video từ máy</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSourceTab('cn_link');
              setErrorMsg(null);
            }}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
              sourceTab === 'cn_link'
                ? 'bg-blue-600 text-white'
                : 'bg-slate-900/70 text-slate-300 hover:bg-slate-800 border border-slate-800'
            }`}
          >
            <Link2 className="h-4 w-4" />
            <span>Thêm link phim Trung Quốc</span>
          </button>
        </div>

        {/* Upload mode */}
        {sourceTab === 'upload' && (
          <div className="space-y-4">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                const dropped = e.dataTransfer.files?.[0];
                if (dropped) handleFileChosen(dropped);
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`cursor-pointer rounded-xl border-2 border-dashed p-6 sm:p-8 text-center transition-colors ${
                dragActive
                  ? 'border-blue-500 bg-blue-500/10'
                  : 'border-slate-700/80 hover:border-slate-600 bg-slate-950/40'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".mp4,.mov,.mkv,video/mp4,video/quicktime,video/x-matroska"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleFileChosen(f);
                }}
              />
              {file ? (
                <div className="flex flex-col items-center gap-2">
                  <FileVideo className="h-9 w-9 text-blue-400" />
                  <p className="text-sm font-medium text-slate-100 break-all">
                    {file.name}
                  </p>
                  <p className="text-xs text-slate-400">
                    {formatBytes(file.size)} · Thời lượng{' '}
                    {videoDurationSec ? formatDuration(videoDurationSec) : 'đang đọc...'} ·{' '}
                    Khung {detectedAspect}
                  </p>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-2">
                  <UploadCloud className="h-9 w-9 text-slate-500" />
                  <p className="text-sm font-medium text-slate-200">
                    Kéo thả video hoặc bấm để chọn file
                  </p>
                  <p className="text-xs text-slate-400">
                    Hỗ trợ MP4, MOV, MKV tối đa 500 MB · Video dài hơn 3 phút sẽ tự cắt
                    thành nhiều phần
                  </p>
                </div>
              )}
            </div>

            {videoDurationSec > MAX_PART_DURATION_SEC && (
              <div className="flex items-start gap-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 px-4 py-3 text-xs text-amber-200">
                <Scissors className="h-4 w-4 shrink-0 mt-0.5 text-amber-400" />
                <div>
                  Video dài <strong>{formatDuration(videoDurationSec)}</strong> — hệ
                  thống sẽ tự động chia thành{' '}
                  <strong>{splitPartCount} phần</strong> (mỗi phần tối đa 3 phút) và
                  ưu tiên dịch xong Phần 01 ngay.
                </div>
              </div>
            )}
          </div>
        )}

        {/* Chinese streaming link mode */}
        {sourceTab === 'cn_link' && (
          <div className="space-y-4">
            <div className="space-y-2">
              <label
                htmlFor="cn-link-input"
                className="block text-sm font-medium text-slate-200"
              >
                Dán đường dẫn hoặc đoạn chia sẻ từ trang phim Trung Quốc
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  id="cn-link-input"
                  type="text"
                  value={linkInput}
                  onChange={(e) => setLinkInput(e.target.value)}
                  placeholder="VD: https://www.bilibili.com/video/BV..., https://v.douyin.com/..., iQIYI, Youku, Tencent Video, .mp4/.m3u8"
                  className="flex-1 px-3.5 py-2.5 rounded-lg bg-slate-950/70 border border-slate-700/80 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <button
                  type="button"
                  onClick={handleInspectLink}
                  disabled={!parsedLink || linkInspecting}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-sm font-medium text-slate-100 border border-slate-700 whitespace-nowrap"
                >
                  {linkInspecting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Search className="h-4 w-4" />
                  )}
                  <span>Kiểm tra link</span>
                </button>
              </div>
              <p className="text-xs text-slate-400">
                Nhận diện tự động: {SUPPORTED_CN_PLATFORMS.join(' · ')} và link web phim
                Trung Quốc khác.
              </p>
            </div>

            {parsedLink && (
              <div className="rounded-xl bg-slate-950/60 border border-slate-800 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm text-slate-100">
                    <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                    <span className="font-medium">{parsedLink.platformLabel}</span>
                    {parsedLink.videoId && (
                      <span className="text-xs text-slate-400">
                        ID: {parsedLink.videoId}
                      </span>
                    )}
                    {parsedLink.shortCode && (
                      <span className="text-xs text-slate-400">
                        Mã: {parsedLink.shortCode}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-xs text-slate-300">
                    <span>Khung hình nguồn:</span>
                    <button
                      type="button"
                      onClick={() => setLinkAspect('16:9')}
                      className={`px-2.5 py-1 rounded-md border ${
                        linkAspect === '16:9'
                          ? 'bg-blue-600/20 border-blue-500 text-blue-200'
                          : 'bg-slate-900 border-slate-700 text-slate-400'
                      }`}
                    >
                      16:9 (Phim bộ)
                    </button>
                    <button
                      type="button"
                      onClick={() => setLinkAspect('9:16')}
                      className={`px-2.5 py-1 rounded-md border ${
                        linkAspect === '9:16'
                          ? 'bg-blue-600/20 border-blue-500 text-blue-200'
                          : 'bg-slate-900 border-slate-700 text-slate-400'
                      }`}
                    >
                      9:16 (Video dọc)
                    </button>
                  </div>
                </div>

                <p className="text-xs text-slate-400 break-all">
                  Link sạch: {parsedLink.cleanUrl}
                </p>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <label className="text-xs text-slate-300 flex items-center gap-2">
                    <span>Thời lượng ước tính (giây, để tự chia 3 phút/phần):</span>
                    <input
                      type="number"
                      min={0}
                      max={14400}
                      value={linkDurationInput}
                      onChange={(e) =>
                        setLinkDurationInput(Math.max(0, Number(e.target.value) || 0))
                      }
                      className="w-24 px-2.5 py-1 rounded-md bg-slate-900 border border-slate-700 text-slate-100 text-xs"
                    />
                  </label>
                  {splitPartCount > 1 && (
                    <span className="text-xs text-amber-300">
                      Sẽ tự chia thành {splitPartCount} phần (3 phút/phần)
                    </span>
                  )}
                </div>

                <p className="text-xs text-slate-400">
                  {linkInspectMsg || parsedLink.workerHint}
                </p>

                {linkInspectMeta?.title && (
                  <p className="text-xs text-emerald-300">
                    Tiêu đề gợi ý: {linkInspectMeta.title}
                    {linkInspectMeta.author ? ` · ${linkInspectMeta.author}` : ''}
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {/* Project & Export Settings */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 pt-2 border-t border-slate-800/80">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs text-slate-300">
              <span>Dự án phim</span>
              {projects.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setProjectMode((m) => (m === 'existing' ? 'new' : 'existing'))
                  }
                  className="text-blue-400 hover:underline"
                >
                  {projectMode === 'existing' ? '+ Tạo dự án mới' : 'Chọn dự án có sẵn'}
                </button>
              )}
            </div>
            {projectMode === 'existing' && projects.length > 0 ? (
              <select
                value={selectedProjectId}
                onChange={(e) => setSelectedProjectId(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg bg-slate-950/70 border border-slate-700/80 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                value={newProjectTitle}
                onChange={(e) => setNewProjectTitle(e.target.value)}
                placeholder="VD: Cổ Trang Tập 1"
                className="w-full px-3 py-2.5 rounded-lg bg-slate-950/70 border border-slate-700/80 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            )}
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs text-slate-300">
              Tên tập phim / video
            </label>
            <input
              type="text"
              value={episodeTitle}
              onChange={(e) => setEpisodeTitle(e.target.value)}
              placeholder="VD: Tập 01"
              className="w-full px-3 py-2.5 rounded-lg bg-slate-950/70 border border-slate-700/80 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs text-slate-300">Chế độ đầu ra</label>
            <select
              value={outputMode}
              onChange={(e) => setOutputMode(e.target.value as OutputMode)}
              className="w-full px-3 py-2.5 rounded-lg bg-slate-950/70 border border-slate-700/80 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="voiceover">Chỉ nghe & đọc thuyết minh (Phụ đề để sau)</option>
              <option value="both">Giọng thuyết minh + Phụ đề Vietsub</option>
              <option value="vietsub">Chỉ phụ đề Vietsub</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs text-slate-300">Khung hình xuất</label>
            <select
              value={exportAspect}
              onChange={(e) => setExportAspect(e.target.value as ExportAspect)}
              className="w-full px-3 py-2.5 rounded-lg bg-slate-950/70 border border-slate-700/80 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="original">Giữ nguyên gốc</option>
              <option value="9:16">Dọc 9:16 (TikTok / Douyin / Reels)</option>
              <option value="16:9">Ngang 16:9 (YouTube / Phim bộ)</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs text-slate-300">
              Xử lý nền khi chuyển dọc 9:16
            </label>
            <select
              value={verticalFillMode}
              onChange={(e) =>
                setVerticalFillMode(e.target.value as 'crop' | 'blur')
              }
              className="w-full px-3 py-2.5 rounded-lg bg-slate-950/70 border border-slate-700/80 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="blur">Làm mờ nền 2 đầu (giữ trọn khung)</option>
              <option value="crop">Cắt giữa khung hình</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs text-slate-300">Chất lượng xuất</label>
            <select
              value={exportQuality}
              onChange={(e) =>
                setExportQuality(e.target.value as '720p' | '1080p')
              }
              className="w-full px-3 py-2.5 rounded-lg bg-slate-950/70 border border-slate-700/80 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="720p">720p HD (Nhanh, tiết kiệm dung lượng)</option>
              <option value="1080p">1080p Full HD</option>
            </select>
          </div>
        </div>

        <label className="flex items-start gap-2.5 text-xs text-slate-300 cursor-pointer">
          <input
            type="checkbox"
            checked={rightsConfirmed}
            onChange={(e) => setRightsConfirmed(e.target.checked)}
            className="mt-0.5 rounded border-slate-600 bg-slate-900 text-blue-600 focus:ring-blue-500"
          />
          <span>
            Tôi xác nhận có quyền sử dụng hợp pháp video/đường dẫn này để dịch phụ
            đề và thuyết minh tiếng Việt.
          </span>
        </label>

        {errorMsg && (
          <div className="flex items-start gap-2 rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-xs text-rose-200">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-rose-400" />
            <span>{errorMsg}</span>
          </div>
        )}

        {statusNote && (
          <div className="flex items-start gap-2 rounded-xl bg-blue-500/10 border border-blue-500/30 px-4 py-3 text-xs text-blue-200">
            <Sparkles className="h-4 w-4 shrink-0 mt-0.5 text-blue-400" />
            <span>{statusNote}</span>
          </div>
        )}

        {submitting && uploadPercent > 0 && uploadPercent < 100 && (
          <div className="space-y-1">
            <div className="flex justify-between text-xs text-slate-400">
              <span>Đang tải video lên Backblaze B2...</span>
              <span>{uploadPercent}%</span>
            </div>
            <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-blue-500 transition-all"
                style={{ width: `${uploadPercent}%` }}
              />
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-sm font-medium text-white transition-colors"
          >
            {submitting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Wand2 className="h-4 w-4" />
            )}
            <span>
              {submitting
                ? 'Đang nghe & dịch phim...'
                : sourceTab === 'upload'
                ? splitPartCount > 1
                  ? `Tách ${splitPartCount} phần, nghe & đọc dịch Phần 01`
                  : 'Tải lên, nghe & đọc dịch tiếng Việt'
                : 'Thêm link & Tạo tác vụ đọc dịch'}
            </span>
          </button>
          <span className="text-xs text-slate-500">
            Dịch xong sẽ tự phát giọng đọc tiếng Việt trực tiếp trên phim ngay bên dưới.
          </span>
        </div>
      </form>

      {/* Integrated Studio: Separate Subtitle / Voiceover / Preview */}
      {jobs.length > 0 && activeJob && (
        <section className="bg-[#0D1224] border border-slate-800/90 rounded-2xl overflow-hidden">
          {/* Studio top bar */}
          <div className="p-5 border-b border-slate-800/80 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <h2 className="font-display text-lg font-semibold text-slate-50 truncate">
                  Bàn chỉnh sửa: {activeJob.episodeTitle}
                </h2>
                <p className="text-xs text-slate-400">
                  {activeProject ? `${activeProject.title} · ` : ''}
                  {activeJob.cues.length} câu thoại
                  {separateVoiceCount > 0
                    ? ` · ${separateVoiceCount} câu tách riêng lời đọc`
                    : ' · Lời đọc đang dùng theo phụ đề'}
                  {activeJob.sourceUrl ? ` · Nguồn link` : ''}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={activeJob.id}
                  onChange={(e) => {
                    stopSpeech();
                    setActiveStudioJobId(e.target.value);
                  }}
                  aria-label="Chọn tập phim cần chỉnh sửa"
                  className="max-w-[280px] px-3 py-2 rounded-lg bg-slate-950 border border-slate-700/80 text-xs text-slate-100"
                >
                  {jobs.map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.episodeTitle} ({j.cues.length} câu)
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={handleExportSRT}
                  disabled={activeJob.cues.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 border border-slate-700 text-xs font-medium text-slate-100"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>.SRT</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportASS}
                  disabled={activeJob.cues.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 border border-slate-700 text-xs font-medium text-slate-100"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>.ASS</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportVoiceTXT}
                  disabled={activeJob.cues.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 border border-slate-700 text-xs font-medium text-slate-100"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Kịch bản giọng</span>
                </button>
              </div>
            </div>

            {/* Split 3-minute part tabs if multiple created */}
            {createdParts.length > 1 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-slate-400">Các phần 3 phút:</span>
                {createdParts.map((cp) => {
                  const pJob = jobs.find((j) => j.id === cp.id);
                  const isActive = activeJob.id === cp.id;
                  const cueCount = pJob?.cues.length ?? 0;
                  return (
                    <div key={cp.id} className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setActiveStudioJobId(cp.id)}
                        className={`px-3 py-1.5 rounded-lg text-xs border transition-colors ${
                          isActive
                            ? 'bg-blue-600/20 border-blue-500 text-blue-200'
                            : 'bg-slate-900 border-slate-800 text-slate-300 hover:bg-slate-800'
                        }`}
                      >
                        Phần {cp.partIndex}/{cp.totalParts} ({cueCount} câu)
                      </button>
                      {pJob && cueCount === 0 && (
                        <button
                          type="button"
                          disabled={translatingPartId === cp.id}
                          onClick={() => void handleTranslatePart(pJob)}
                          className="px-2 py-1.5 rounded-lg text-xs bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-200"
                        >
                          {translatingPartId === cp.id ? 'Đang dịch...' : 'Dịch AI'}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Voiceover-first Studio Tabs */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setStudioTab('preview')}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                  studioTab === 'preview'
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-900 text-slate-300 hover:bg-slate-800 border border-slate-800'
                }`}
              >
                <Film className="h-4 w-4" />
                <span>Nghe & Xem phim dịch</span>
              </button>
              <button
                type="button"
                onClick={() => setStudioTab('voice')}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                  studioTab === 'voice'
                    ? 'bg-violet-600 text-white'
                    : 'bg-slate-900 text-slate-300 hover:bg-slate-800 border border-slate-800'
                }`}
              >
                <Mic className="h-4 w-4" />
                <span>Lời đọc & Giọng AI ({activeJob.cues.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setStudioTab('subtitle')}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                  studioTab === 'subtitle'
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-900 text-slate-400 hover:bg-slate-800 border border-slate-800'
                }`}
              >
                <Subtitles className="h-4 w-4" />
                <span>Phụ đề (để sau)</span>
              </button>
              {activeJob.cues.length > 0 && effectiveVideoUrl && (
                <button
                  type="button"
                  onClick={startWatchWithDubbing}
                  className="ml-auto inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-gradient-to-r from-violet-600 to-emerald-600 hover:from-violet-500 hover:to-emerald-500 text-sm font-medium text-white shadow-sm"
                >
                  <Play className="h-4 w-4" />
                  <span>Phát đọc dịch trên phim</span>
                </button>
              )}
            </div>
          </div>

          {/* Tab 1: Subtitle Text (Separate On-Screen Captions) */}
          {studioTab === 'subtitle' && (
            <div className="p-5 space-y-4">
              {/* Find & Replace bar */}
              <div className="flex flex-col lg:flex-row lg:items-center gap-2.5 bg-slate-950/60 border border-slate-800 rounded-xl p-3">
                <input
                  type="text"
                  value={findText}
                  onChange={(e) => setFindText(e.target.value)}
                  placeholder="Tìm từ sai (VD: tên nhân vật, đại từ)..."
                  className="flex-1 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100 placeholder:text-slate-500"
                />
                <input
                  type="text"
                  value={replaceText}
                  onChange={(e) => setReplaceText(e.target.value)}
                  placeholder="Thay bằng từ đúng..."
                  className="flex-1 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100 placeholder:text-slate-500"
                />
                <select
                  value={replaceScope}
                  onChange={(e) =>
                    setReplaceScope(
                      e.target.value as 'subtitle' | 'voice' | 'both'
                    )
                  }
                  className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100"
                >
                  <option value="both">Cả phụ đề & giọng</option>
                  <option value="subtitle">Chỉ phụ đề</option>
                  <option value="voice">Chỉ giọng đọc</option>
                </select>
                <button
                  type="button"
                  onClick={handleBulkReplace}
                  className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white whitespace-nowrap"
                >
                  Thay tất cả
                </button>
                <button
                  type="button"
                  onClick={handleAddCue}
                  className="inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-100 whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Thêm câu</span>
                </button>
              </div>
              {replaceFeedback && (
                <p className="text-xs text-blue-300">{replaceFeedback}</p>
              )}

              {activeJob.cues.length === 0 ? (
                <div className="py-12 px-4 text-center space-y-3 border border-dashed border-slate-800 rounded-xl">
                  <input
                    ref={attachJobFileInputRef}
                    type="file"
                    accept=".mp4,.mov,.mkv,video/mp4,video/quicktime,video/x-matroska"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleAttachFileAndTranslate(f);
                      e.target.value = '';
                    }}
                  />
                  <p className="text-sm text-slate-300">
                    Tập phim này chưa có dòng phụ đề nào.
                  </p>
                  {activeJob.sourceUrl && !activeJob.inputStorageKey && (
                    <p className="text-xs text-slate-400 max-w-xl mx-auto">
                      Đây là tập tạo từ link phim. Bạn có thể gửi{' '}
                      <strong>Cloud Worker</strong> tự tải video công khai (không cần
                      đăng nhập) bằng yt-dlp, hoặc chọn file MP4 từ máy để AI dịch ngay.
                    </p>
                  )}
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      disabled={translatingPartId === activeJob.id}
                      onClick={() => attachJobFileInputRef.current?.click()}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-medium text-white"
                    >
                      {translatingPartId === activeJob.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <UploadCloud className="h-3.5 w-3.5" />
                      )}
                      <span>Chọn file MP4 để AI dịch ngay</span>
                    </button>
                    {activeJob.inputStorageKey && (
                      <button
                        type="button"
                        disabled={translatingPartId === activeJob.id}
                        onClick={() => void handleTranslatePart(activeJob)}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white"
                      >
                        {translatingPartId === activeJob.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="h-3.5 w-3.5" />
                        )}
                        <span>Dịch AI từ file đã lưu trên B2</span>
                      </button>
                    )}
                    {activeJob.sourceUrl && !activeJob.inputStorageKey && (
                      <button
                        type="button"
                        disabled={rendering}
                        onClick={() => {
                          setStudioTab('preview');
                          void handleRenderMp4();
                        }}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white"
                      >
                        {rendering ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Link2 className="h-3.5 w-3.5" />
                        )}
                        <span>Gửi Worker tải link công khai</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleAddCue}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-100"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Tự thêm câu thủ công</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3 max-h-[560px] overflow-y-auto pr-1">
                  {activeJob.cues.map((cue, idx) => (
                    <div
                      key={cue.id}
                      className="rounded-xl bg-slate-950/60 border border-slate-800 p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                          <span className="font-semibold text-slate-200">
                            #{String(idx + 1).padStart(2, '0')}
                          </span>
                          <label className="flex items-center gap-1">
                            <span>Từ</span>
                            <input
                              type="number"
                              step="0.1"
                              min={0}
                              value={cue.startSec}
                              onChange={(e) =>
                                handleSubtitleChange(cue.id, {
                                  startSec: Math.max(
                                    0,
                                    Number(e.target.value) || 0
                                  ),
                                })
                              }
                              className="w-16 px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-slate-100"
                            />
                            <span>s</span>
                          </label>
                          <label className="flex items-center gap-1">
                            <span>đến</span>
                            <input
                              type="number"
                              step="0.1"
                              min={0}
                              value={cue.endSec}
                              onChange={(e) =>
                                handleSubtitleChange(cue.id, {
                                  endSec: Math.max(
                                    0,
                                    Number(e.target.value) || 0
                                  ),
                                })
                              }
                              className="w-16 px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-slate-100"
                            />
                            <span>s</span>
                          </label>
                          <span className="text-slate-500">
                            ({formatSecShort(cue.startSec)}–
                            {formatSecShort(cue.endSec)})
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              speakingCueId === cue.id
                                ? stopSpeech()
                                : handlePreviewSingleCue(cue)
                            }
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-violet-600/20 hover:bg-violet-600/30 border border-violet-500/40 text-[11px] text-violet-200"
                          >
                            {speakingCueId === cue.id ? (
                              <Square className="h-3 w-3" />
                            ) : (
                              <Volume2 className="h-3 w-3" />
                            )}
                            <span>
                              {speakingCueId === cue.id ? 'Dừng' : 'Nghe đọc'}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setStudioTab('voice')}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] text-slate-200"
                          >
                            <Mic className="h-3 w-3" />
                            <span>Sửa lời đọc</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteCue(cue.id)}
                            aria-label="Xóa câu"
                            className="p-1.5 text-slate-500 hover:text-rose-400 rounded-md hover:bg-slate-800"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <label className="block text-[11px] text-slate-400">
                            Lời thoại gốc (Tiếng Trung)
                          </label>
                          <textarea
                            rows={2}
                            value={cue.chineseText}
                            onChange={(e) =>
                              handleSubtitleChange(cue.id, {
                                chineseText: e.target.value,
                              })
                            }
                            className="w-full px-3 py-2 rounded-lg bg-slate-900/90 border border-slate-800 text-xs text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500 resize-y"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="block text-[11px] text-blue-300">
                            Chữ phụ đề hiển thị (Tiếng Việt)
                          </label>
                          <textarea
                            rows={2}
                            value={cue.vietnameseText}
                            onChange={(e) =>
                              handleSubtitleChange(cue.id, {
                                vietnameseText: e.target.value,
                              })
                            }
                            className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-blue-500/30 text-sm text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500 resize-y"
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Tab 2: Voiceover Track (Separate Spoken Script & Voice Mixer) */}
          {studioTab === 'voice' && (
            <div className="p-5 space-y-5">
              {/* Voice mix controls */}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 bg-slate-950/60 border border-slate-800 rounded-xl p-4">
                <div className="space-y-1">
                  <label className="block text-xs text-violet-300 font-medium">
                    Chất lượng giọng đọc AI
                  </label>
                  <select
                    value={activeJob.voiceoverConfig.ttsProvider ?? 'gemini_lite'}
                    onChange={(e) =>
                      onUpdateVoiceConfig?.(activeJob.id, {
                        ...activeJob.voiceoverConfig,
                        ttsProvider: e.target.value as TtsProvider,
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-violet-500/40 text-xs text-slate-100"
                  >
                    <option value="gemini_lite">
                      Gemini 3.8 Truyền cảm (Khuyên dùng — tự nhiên như phim)
                    </option>
                    <option value="gemini_drama">
                      Gemini 3.8 Diễn xuất cao (Kịch tính, có lấy hơi/cảm xúc)
                    </option>
                    <option value="edge">
                      Edge-TTS Miễn phí (Chuẩn rõ, ít biểu cảm hơn)
                    </option>
                  </select>
                </div>

                <div className="space-y-1 md:col-span-1 lg:col-span-2">
                  <label className="block text-xs text-violet-300 font-medium">
                    Cảm xúc / Diễn xuất chung của phim
                  </label>
                  <select
                    value={activeJob.voiceoverConfig.voiceActingStyle ?? 'auto'}
                    onChange={(e) =>
                      onUpdateVoiceConfig?.(activeJob.id, {
                        ...activeJob.voiceoverConfig,
                        voiceActingStyle: e.target.value,
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-violet-500/40 text-xs text-slate-100"
                  >
                    {VOICE_EMOTION_PRESETS.map((preset) => (
                      <option key={preset.id} value={preset.id}>
                        {preset.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="block text-xs text-slate-300">
                    Giọng Nam
                  </label>
                  <select
                    value={activeJob.voiceoverConfig.maleVoiceId}
                    onChange={(e) =>
                      onUpdateVoiceConfig?.(activeJob.id, {
                        ...activeJob.voiceoverConfig,
                        maleVoiceId: e.target.value,
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100"
                  >
                    {VIETNAMESE_VOICES.filter((v) => v.role === 'male').map(
                      (v) => (
                        <option key={v.id} value={v.id}>
                          {v.name}
                        </option>
                      )
                    )}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="block text-xs text-slate-300">
                    Giọng Nữ
                  </label>
                  <select
                    value={activeJob.voiceoverConfig.femaleVoiceId}
                    onChange={(e) =>
                      onUpdateVoiceConfig?.(activeJob.id, {
                        ...activeJob.voiceoverConfig,
                        femaleVoiceId: e.target.value,
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100"
                  >
                    {VIETNAMESE_VOICES.filter((v) => v.role === 'female').map(
                      (v) => (
                        <option key={v.id} value={v.id}>
                          {v.name}
                        </option>
                      )
                    )}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="block text-xs text-slate-300">
                    Giọng Dẫn chuyện
                  </label>
                  <select
                    value={activeJob.voiceoverConfig.narratorVoiceId}
                    onChange={(e) =>
                      onUpdateVoiceConfig?.(activeJob.id, {
                        ...activeJob.voiceoverConfig,
                        narratorVoiceId: e.target.value,
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100"
                  >
                    {VIETNAMESE_VOICES.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="flex justify-between text-xs text-slate-300">
                    <span>Tốc độ đọc</span>
                    <span>
                      {activeJob.voiceoverConfig.speechRate.toFixed(2)}x
                    </span>
                  </label>
                  <input
                    type="range"
                    min={0.8}
                    max={1.4}
                    step={0.05}
                    value={activeJob.voiceoverConfig.speechRate}
                    onChange={(e) =>
                      onUpdateVoiceConfig?.(activeJob.id, {
                        ...activeJob.voiceoverConfig,
                        speechRate: Number(e.target.value),
                      })
                    }
                    className="w-full accent-violet-500"
                  />
                </div>

                <div className="space-y-1">
                  <label className="flex justify-between text-xs text-slate-300">
                    <span>Âm lượng giọng thuyết minh</span>
                    <span>{activeJob.voiceoverConfig.voiceVolume}%</span>
                  </label>
                  <input
                    type="range"
                    min={20}
                    max={100}
                    value={activeJob.voiceoverConfig.voiceVolume}
                    onChange={(e) =>
                      onUpdateVoiceConfig?.(activeJob.id, {
                        ...activeJob.voiceoverConfig,
                        voiceVolume: Number(e.target.value),
                      })
                    }
                    className="w-full accent-violet-500"
                  />
                </div>

                <div className="space-y-1">
                  <label className="flex justify-between text-xs text-slate-300">
                    <span>Âm lượng tiếng gốc (nhạc nền)</span>
                    <span>
                      {activeJob.voiceoverConfig.originalDialogueVolume}%
                    </span>
                  </label>
                  <input
                    type="range"
                    min={0}
                    max={60}
                    value={activeJob.voiceoverConfig.originalDialogueVolume}
                    onChange={(e) =>
                      onUpdateVoiceConfig?.(activeJob.id, {
                        ...activeJob.voiceoverConfig,
                        originalDialogueVolume: Number(e.target.value),
                      })
                    }
                    className="w-full accent-violet-500"
                  />
                </div>

                <div className="md:col-span-2 lg:col-span-3 flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800">
                  <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={activeJob.voiceoverConfig.keepBackgroundMusic}
                        onChange={(e) =>
                          onUpdateVoiceConfig?.(activeJob.id, {
                            ...activeJob.voiceoverConfig,
                            keepBackgroundMusic: e.target.checked,
                          })
                        }
                      />
                      <span>Giữ nhạc nền phim</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={activeJob.voiceoverConfig.autoTimeAlign}
                        onChange={(e) =>
                          onUpdateVoiceConfig?.(activeJob.id, {
                            ...activeJob.voiceoverConfig,
                            autoTimeAlign: e.target.checked,
                          })
                        }
                      />
                      <span>Tự căn khớp thời lượng câu</span>
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleCopyAllSubtitlesToVoice}
                      disabled={activeJob.cues.length === 0}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 border border-slate-700 text-xs text-slate-200"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>Chép lại tất cả từ phụ đề</span>
                    </button>
                    {playingAllSpeech ? (
                      <button
                        type="button"
                        onClick={stopSpeech}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-medium text-white"
                      >
                        <Square className="h-3.5 w-3.5" />
                        <span>Dừng đọc thử</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={handlePlayAllSpeech}
                        disabled={activeJob.cues.length === 0}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-40 text-xs font-medium text-white"
                      >
                        <Play className="h-3.5 w-3.5" />
                        <span>Nghe thử toàn bộ</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="rounded-xl bg-violet-500/10 border border-violet-500/30 p-3.5 space-y-2.5 text-xs">
                <p className="text-violet-100">
                  <strong>Lời đọc phim (thuyết minh)</strong> ở đây được tách riêng
                  khỏi chữ phụ đề. Khi bấm <strong>Nghe</strong> hoặc{' '}
                  <strong>Nghe thử toàn bộ</strong> sẽ đọc trực tiếp bằng trình duyệt;
                  khi bấm <strong>Xuất MP4 + Thuyết minh</strong> máy chủ sẽ ghép giọng
                  đọc tiếng Việt tự nhiên <strong>Edge-TTS</strong> vào video.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-slate-300">Giọng nghe thử trên máy này:</span>
                  <select
                    value={selectedBrowserVoiceUri}
                    onChange={(e) => setSelectedBrowserVoiceUri(e.target.value)}
                    className="max-w-xs px-2.5 py-1 rounded-md bg-slate-900 border border-slate-700 text-xs text-slate-100"
                  >
                    <option value="">
                      Tự động chọn tiếng Việt (
                      {vietnameseBrowserVoices.length} giọng có sẵn)
                    </option>
                    {vietnameseBrowserVoices.map((v) => (
                      <option key={v.voiceURI} value={v.voiceURI}>
                        {v.name} ({v.lang})
                      </option>
                    ))}
                    {availableVoices
                      .filter((v) => !vietnameseBrowserVoices.includes(v))
                      .slice(0, 20)
                      .map((v) => (
                        <option key={v.voiceURI} value={v.voiceURI}>
                          {v.name} ({v.lang})
                        </option>
                      ))}
                  </select>
                  {vietnameseBrowserVoices.length === 0 && (
                    <span className="text-amber-300">
                      Trình duyệt này chưa có gói giọng tiếng Việt dự phòng — mở bằng
                      Edge để có sẵn giọng Việt, hoặc bật API Gemini TTS trên máy chủ
                      để nghe trực tiếp giọng diễn viên điện ảnh.
                    </span>
                  )}
                </div>
                {ttsHintMsg && (
                  <p className="text-amber-300 pt-1">{ttsHintMsg}</p>
                )}
              </div>

              {/* Separate voice script list */}
              {activeJob.cues.length === 0 ? (
                <div className="py-10 text-center text-sm text-slate-400 border border-dashed border-slate-800 rounded-xl">
                  Chưa có câu thoại nào để tách lời thuyết minh.
                </div>
              ) : (
                <div className="space-y-3 max-h-[540px] overflow-y-auto pr-1">
                  {activeJob.cues.map((cue, idx) => {
                    const effectiveVoiceText =
                      cue.voiceText ?? cue.vietnameseText;
                    const isDiverged =
                      cue.voiceText !== undefined &&
                      cue.voiceText.trim() !== cue.vietnameseText.trim();
                    const isSpeaking = speakingCueId === cue.id;
                    return (
                      <div
                        key={cue.id}
                        className="rounded-xl bg-slate-950/60 border border-slate-800 p-4 space-y-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-semibold text-slate-200">
                              #{String(idx + 1).padStart(2, '0')}
                            </span>
                            <span className="text-slate-500">
                              {formatSecShort(cue.startSec)}–
                              {formatSecShort(cue.endSec)}
                            </span>
                            <select
                              value={cue.speaker}
                              onChange={(e) =>
                                handleVoiceCueChange(cue.id, {
                                  speaker: e.target.value as SpeakerRole,
                                })
                              }
                              className="px-2 py-1 rounded bg-slate-900 border border-slate-700 text-xs text-slate-100"
                            >
                              {(['male', 'female', 'narrator'] as SpeakerRole[]).map(
                                (role) => (
                                  <option key={role} value={role}>
                                    {SPEAKER_LABELS[role]}
                                  </option>
                                )
                              )}
                            </select>
                            <input
                              type="text"
                              value={cue.characterName}
                              onChange={(e) =>
                                handleVoiceCueChange(cue.id, {
                                  characterName: e.target.value,
                                })
                              }
                              placeholder="Tên nhân vật"
                              className="w-28 px-2 py-1 rounded bg-slate-900 border border-slate-700 text-xs text-slate-100 placeholder:text-slate-500"
                            />
                            <select
                              value={
                                activeJob.voiceoverConfig.voiceEmotionOverrides?.[
                                  cue.id
                                ] ??
                                activeJob.voiceoverConfig.voiceEmotionOverrides?.[
                                  String(cue.index)
                                ] ??
                                ''
                              }
                              onChange={(e) => {
                                const nextVal = e.target.value;
                                const nextMap = {
                                  ...(activeJob.voiceoverConfig
                                    .voiceEmotionOverrides ?? {}),
                                };
                                if (!nextVal) {
                                  delete nextMap[cue.id];
                                  delete nextMap[String(cue.index)];
                                } else {
                                  nextMap[cue.id] = nextVal;
                                  nextMap[String(cue.index)] = nextVal;
                                }
                                onUpdateVoiceConfig?.(activeJob.id, {
                                  ...activeJob.voiceoverConfig,
                                  voiceEmotionOverrides: nextMap,
                                });
                              }}
                              className="px-2 py-1 rounded bg-slate-900 border border-violet-500/40 text-xs text-violet-200"
                            >
                              <option value="">Cảm xúc chung</option>
                              {VOICE_EMOTION_PRESETS.map((preset) => (
                                <option key={preset.id} value={preset.id}>
                                  {preset.label}
                                </option>
                              ))}
                            </select>
                            <span
                              className={`text-[11px] ${
                                isDiverged ? 'text-violet-300' : 'text-slate-500'
                              }`}
                            >
                              {isDiverged ? 'Đã tách riêng' : 'Theo phụ đề'}
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5">
                            {isDiverged && (
                              <button
                                type="button"
                                onClick={() => handleResetVoiceToSubtitle(cue.id)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-300"
                              >
                                <Copy className="h-3 w-3" />
                                <span>Chép từ phụ đề</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                isSpeaking
                                  ? stopSpeech()
                                  : handlePreviewSingleCue(cue)
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-violet-600/20 hover:bg-violet-600/30 border border-violet-500/40 text-xs text-violet-200"
                            >
                              {isSpeaking ? (
                                <Square className="h-3 w-3" />
                              ) : (
                                <Volume2 className="h-3 w-3" />
                              )}
                              <span>{isSpeaking ? 'Dừng' : 'Nghe'}</span>
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          <div className="rounded-lg bg-slate-900/50 border border-slate-800/80 px-3 py-2 text-xs text-slate-400">
                            <span className="block text-[10px] text-slate-500 mb-1">
                              Phụ đề hiển thị (tham chiếu)
                            </span>
                            {cue.vietnameseText || '—'}
                          </div>
                          <div className="space-y-1">
                            <label className="block text-[11px] text-violet-300">
                              Lời đọc thuyết minh (tách riêng)
                            </label>
                            <textarea
                              rows={2}
                              value={effectiveVoiceText}
                              onChange={(e) =>
                                handleVoiceCueChange(cue.id, {
                                  voiceText: e.target.value,
                                })
                              }
                              className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-violet-500/30 text-sm text-slate-100 focus:outline-none focus:ring-1 focus:ring-violet-500 resize-y"
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Tab 3: Preview & Export MP4 */}
          {studioTab === 'preview' && (
            <div className="p-5 grid grid-cols-1 lg:grid-cols-5 gap-6">
              {/* Video preview */}
              <div className="lg:col-span-3 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
                  <div className="flex flex-wrap items-center gap-3">
                    <span>Xem phim & nghe dịch</span>
                    <label className="inline-flex items-center gap-1.5 text-violet-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={autoSpeakOnPreview}
                        onChange={(e) => {
                          setAutoSpeakOnPreview(e.target.checked);
                          if (!e.target.checked) stopSpeech();
                          if (previewVideoRef.current) {
                            previewVideoRef.current.volume = e.target.checked
                              ? Math.max(
                                  0.05,
                                  Math.min(
                                    1,
                                    (activeJob.voiceoverConfig
                                      .originalDialogueVolume ?? 18) / 100
                                  )
                                )
                              : 1;
                          }
                        }}
                      />
                      <span>Đọc thuyết minh tiếng Việt</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 text-slate-400 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showSubtitlesOnPreview}
                        onChange={(e) =>
                          setShowSubtitlesOnPreview(e.target.checked)
                        }
                      />
                      <span>Hiện phụ đề tạm</span>
                    </label>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {(['original', '9:16', '16:9'] as ExportAspect[]).map(
                      (asp) => (
                        <button
                          key={asp}
                          type="button"
                          onClick={() =>
                            onUpdateExportSettings?.(
                              activeJob.id,
                              asp,
                              activeJob.verticalFillMode
                            )
                          }
                          className={`px-2.5 py-1 rounded border ${
                            activeJob.exportAspect === asp
                              ? 'bg-emerald-600/20 border-emerald-500 text-emerald-200'
                              : 'bg-slate-900 border-slate-700 text-slate-400'
                          }`}
                        >
                          {asp === 'original' ? 'Gốc' : asp}
                        </button>
                      )
                    )}
                  </div>
                </div>

                <div
                  className={`relative rounded-xl overflow-hidden bg-black border border-slate-800 ${previewAspectClass}`}
                >
                  {effectiveVideoUrl ? (
                    <video
                      ref={previewVideoRef}
                      src={effectiveVideoUrl}
                      controls
                      onPlay={(e) => {
                        setAutoPlayBlocked(false);
                        if (autoSpeakOnPreview) {
                          e.currentTarget.volume = Math.max(
                            0.05,
                            Math.min(
                              1,
                              (activeJob.voiceoverConfig
                                .originalDialogueVolume ?? 18) / 100
                            )
                          );
                        } else {
                          e.currentTarget.volume = 1;
                        }
                      }}
                      onPause={() => stopSpeech()}
                      onEnded={() => {
                        lastSpokenPreviewCueRef.current = null;
                        stopSpeech();
                      }}
                      onSeeking={() => {
                        lastSpokenPreviewCueRef.current = null;
                        stopSpeech();
                      }}
                      onTimeUpdate={(e) => {
                        const t = e.currentTarget.currentTime;
                        setCurrentTimeSec(t);
                        if (!autoSpeakOnPreview || e.currentTarget.paused) return;
                        const matchedIdx = activeJob.cues.findIndex(
                          (c) => t >= c.startSec && t <= c.endSec
                        );
                        if (matchedIdx !== -1) {
                          const matched = activeJob.cues[matchedIdx];
                          if (lastSpokenPreviewCueRef.current !== matched.id) {
                            lastSpokenPreviewCueRef.current = matched.id;
                            stopSpeech();
                            speechQueueAbortRef.current = false;
                            speakCue(matched);
                            // Prefetch next 2 cues for seamless expressive dubbing
                            activeJob.cues
                              .slice(matchedIdx + 1, matchedIdx + 3)
                              .forEach(prefetchCueTts);
                          }
                        }
                      }}
                      className={`w-full h-full ${
                        activeJob.verticalFillMode === 'crop'
                          ? 'object-cover'
                          : 'object-contain'
                      }`}
                    />
                  ) : (
                    <img
                      src={activeJob.previewImageUrl}
                      alt={activeJob.episodeTitle}
                      className="w-full h-full object-cover opacity-80"
                    />
                  )}

                  {autoPlayBlocked && effectiveVideoUrl && (
                    <button
                      type="button"
                      onClick={startWatchWithDubbing}
                      className="absolute inset-0 flex items-center justify-center bg-black/50 backdrop-blur-[1px] z-10"
                    >
                      <span className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold shadow-lg">
                        <Play className="h-5 w-5" />
                        <span>Bấm để phát phim kèm thuyết minh</span>
                      </span>
                    </button>
                  )}

                  {showSubtitlesOnPreview && activeCue && (
                    <div
                      className={`pointer-events-none absolute inset-x-4 flex justify-center ${
                        activeJob.subtitleStyle.verticalPosition === 'top'
                          ? 'top-6'
                          : activeJob.subtitleStyle.verticalPosition ===
                            'lower-middle'
                          ? 'bottom-20'
                          : 'bottom-8'
                      }`}
                    >
                      <span
                        className="px-3 py-1 rounded text-center leading-snug max-w-full"
                        style={{
                          fontFamily: activeJob.subtitleStyle.fontFamily,
                          fontSize: `${Math.max(
                            12,
                            Math.min(26, activeJob.subtitleStyle.fontSizePx * 0.78)
                          )}px`,
                          color: activeJob.subtitleStyle.primaryColor,
                          fontWeight: activeJob.subtitleStyle.bold ? 700 : 400,
                          backgroundColor: `rgba(0,0,0,${activeJob.subtitleStyle.backgroundOpacity})`,
                          textShadow: `0 1px 4px ${activeJob.subtitleStyle.outlineColor}`,
                        }}
                      >
                        {activeCue.vietnameseText}
                      </span>
                    </div>
                  )}
                </div>

                {activeCue && (
                  <div className="rounded-xl bg-slate-950/70 border border-violet-500/30 px-4 py-3 flex items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <span className="block text-[11px] text-violet-300 font-medium">
                        Lời đọc thuyết minh câu hiện tại ({SPEAKER_LABELS[activeCue.speaker]}
                        {activeCue.characterName ? ` · ${activeCue.characterName}` : ''}):
                      </span>
                      <p className="text-sm text-slate-100">
                        {activeCue.voiceText ?? activeCue.vietnameseText}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        speakingCueId === activeCue.id
                          ? stopSpeech()
                          : handlePreviewSingleCue(activeCue)
                      }
                      className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-violet-600/20 hover:bg-violet-600/30 border border-violet-500/40 text-xs text-violet-200"
                    >
                      {speakingCueId === activeCue.id ? (
                        <Square className="h-3.5 w-3.5" />
                      ) : (
                        <Volume2 className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {speakingCueId === activeCue.id ? 'Dừng' : 'Nghe'}
                      </span>
                    </button>
                  </div>
                )}

                {loadingPreview && (
                  <p className="text-xs text-slate-400">
                    Đang tải link xem trước từ Backblaze B2...
                  </p>
                )}
              </div>

              {/* Style & Cloud Render actions */}
              <div className="lg:col-span-2 space-y-5">
                <div className="space-y-3 bg-slate-950/60 border border-slate-800 rounded-xl p-4">
                  <h3 className="text-sm font-medium text-slate-100">
                    Mẫu chữ phụ đề
                  </h3>
                  <div className="grid grid-cols-2 gap-2">
                    {SUBTITLE_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() =>
                          onUpdateStyle?.(activeJob.id, preset.style)
                        }
                        className={`text-left px-3 py-2 rounded-lg border text-xs transition-colors ${
                          activeJob.subtitleStyle.presetId === preset.id
                            ? 'bg-emerald-600/15 border-emerald-500 text-emerald-200'
                            : 'bg-slate-900 border-slate-800 text-slate-300 hover:bg-slate-800'
                        }`}
                      >
                        {preset.name.replace('Phụ đề ', '')}
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-2 gap-3 pt-2 text-xs text-slate-300">
                    <label className="space-y-1">
                      <span>Cỡ chữ ({activeJob.subtitleStyle.fontSizePx}px)</span>
                      <input
                        type="range"
                        min={14}
                        max={30}
                        value={activeJob.subtitleStyle.fontSizePx}
                        onChange={(e) =>
                          onUpdateStyle?.(activeJob.id, {
                            ...activeJob.subtitleStyle,
                            fontSizePx: Number(e.target.value),
                          })
                        }
                        className="w-full accent-emerald-500"
                      />
                    </label>
                    <label className="space-y-1">
                      <span>Màu chữ</span>
                      <input
                        type="color"
                        value={activeJob.subtitleStyle.primaryColor}
                        onChange={(e) =>
                          onUpdateStyle?.(activeJob.id, {
                            ...activeJob.subtitleStyle,
                            primaryColor: e.target.value,
                          })
                        }
                        className="w-full h-8 rounded bg-slate-900 border border-slate-700"
                      />
                    </label>
                    <label className="space-y-1 col-span-2">
                      <span>Vị trí phụ đề</span>
                      <select
                        value={activeJob.subtitleStyle.verticalPosition}
                        onChange={(e) =>
                          onUpdateStyle?.(activeJob.id, {
                            ...activeJob.subtitleStyle,
                            verticalPosition: e.target
                              .value as SubtitleStyleConfig['verticalPosition'],
                          })
                        }
                        className="w-full px-2.5 py-1.5 rounded bg-slate-900 border border-slate-700 text-slate-100"
                      >
                        <option value="bottom">Sát dưới</option>
                        <option value="lower-middle">
                          Thấp giữa (tránh nút TikTok/Douyin)
                        </option>
                        <option value="top">Phía trên</option>
                      </select>
                    </label>
                  </div>
                </div>

                <div className="space-y-3 bg-slate-950/60 border border-slate-800 rounded-xl p-4">
                  <h3 className="text-sm font-medium text-slate-100">
                    Xuất video thành phẩm
                  </h3>
                  <button
                    type="button"
                    onClick={handleRenderMp4}
                    disabled={rendering}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-sm font-medium text-white"
                  >
                    {rendering ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Film className="h-4 w-4" />
                    )}
                    <span>
                      {rendering ? 'Đang gửi lệnh...' : 'Xuất MP4 + Thuyết minh'}
                    </span>
                  </button>

                  {activeJob.outputStorageKey && (
                    <button
                      type="button"
                      onClick={handleDownloadOutput}
                      disabled={downloadingMp4}
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white"
                    >
                      <Download className="h-4 w-4" />
                      <span>
                        {downloadingMp4
                          ? 'Đang lấy link...'
                          : 'Tải MP4 thành phẩm'}
                      </span>
                    </button>
                  )}

                  {renderNotice && (
                    <p className="text-xs text-slate-300 bg-slate-900 border border-slate-800 rounded-lg p-3">
                      {renderNotice}
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
};
