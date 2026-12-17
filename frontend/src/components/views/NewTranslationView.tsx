import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileVideo,
  Info,
  Link2,
  Play,
  Plus,
  Scissors,
  Search,
  Sparkles,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import {
  DEFAULT_VOICEOVER_CONFIG,
  downloadTextFile,
  formatBytes,
  formatDuration,
  generateASS,
  generateSRT,
  JOB_PIPELINE_STEPS,
  JOB_STATUS_LABELS,
  SUBTITLE_PRESETS,
} from '../../data/demoData';
import { isSupabaseConfigured } from '../../lib/supabase';
import {
  extractAudioChunksFromFile,
  ExtractedAudioChunk,
  MAX_PART_DURATION_SEC,
} from '../../services/audioExtractor';
import {
  DouyinInspectResult,
  importDouyinLink,
  inspectDouyinLink,
  isBackendConfigured,
  markUploadComplete,
  requestPresignedUpload,
  transcribeAudioChunk,
  translateJobSubtitles,
  uploadFileDirectToStorage,
} from '../../services/backendApi';
import { parseDouyinInput } from '../../services/douyinParser';
import {
  dbCreateJobWithCues,
  dbCreateProjectDetailed,
  dbUpdateJobFields,
} from '../../services/supabaseDb';
import {
  EpisodeJob,
  ExportAspect,
  FilmFormat,
  GlossaryTerm,
  OutputMode,
  Project,
  SpeakerRole,
  SubtitleCue,
} from '../../types/translator';

interface NewTranslationViewProps {
  projects: Project[];
  jobs: EpisodeJob[];
  ownerId: string;
  onCreateJob: (job: EpisodeJob, newProjectTitle?: string, newFormat?: FilmFormat) => void;
  onProjectCreated?: (project: Project) => void;
  onUpdateCues: (jobId: string, cues: SubtitleCue[]) => void;
  onApplyAiCues?: (jobId: string, cues: SubtitleCue[]) => void;
  onOpenSubtitleEditor: (jobId: string) => void;
}

interface SplitPartMeta {
  jobId: string;
  projectId: string;
  projectTitle: string;
  partIndex: number;
  startSec: number;
  endSec: number;
}

function buildSplitPlan(durationSec: number) {
  const safeDuration = Math.max(1, Math.round(durationSec || 60));
  if (safeDuration <= MAX_PART_DURATION_SEC) {
    return [{ partIndex: 1, startSec: 0, endSec: safeDuration }];
  }
  const parts: Array<{ partIndex: number; startSec: number; endSec: number }> = [];
  let idx = 1;
  for (let start = 0; start < safeDuration; start += MAX_PART_DURATION_SEC) {
    const end = Math.min(safeDuration, start + MAX_PART_DURATION_SEC);
    if (end <= start) break;
    parts.push({ partIndex: idx, startSec: start, endSec: end });
    idx += 1;
  }
  return parts;
}

function padTwo(n: number): string {
  return String(n).padStart(2, '0');
}

export const NewTranslationView: React.FC<NewTranslationViewProps> = ({
  projects,
  jobs,
  ownerId,
  onCreateJob,
  onProjectCreated,
  onUpdateCues,
  onApplyAiCues,
  onOpenSubtitleEditor,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cachedChunksByJobRef = useRef<Record<string, ExtractedAudioChunk>>({});

  const [sourceMode, setSourceMode] = useState<'upload' | 'douyin'>('upload');

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [videoObjectUrl, setVideoObjectUrl] = useState<string | null>(null);
  const [detectedDuration, setDetectedDuration] = useState<number>(0);
  const [detectedWidth, setDetectedWidth] = useState<number>(0);
  const [detectedHeight, setDetectedHeight] = useState<number>(0);
  const [detectedAspect, setDetectedAspect] = useState<FilmFormat>('9:16');

  const [douyinInput, setDouyinInput] = useState('');
  const [inspectingDouyin, setInspectingDouyin] = useState(false);
  const [douyinInfo, setDouyinInfo] = useState<DouyinInspectResult | null>(null);
  const [douyinNotice, setDouyinNotice] = useState<string | null>(null);

  const [projectMode, setProjectMode] = useState<'existing' | 'new'>(
    projects.length > 0 ? 'existing' : 'new'
  );
  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    projects[0]?.id ?? ''
  );
  const [newProjectTitle, setNewProjectTitle] = useState('');
  const [episodeTitle, setEpisodeTitle] = useState('');
  const [outputMode, setOutputMode] = useState<OutputMode>('both');
  const [exportAspect, setExportAspect] = useState<ExportAspect>('original');
  const [verticalFillMode, setVerticalFillMode] = useState<'crop' | 'blur'>('blur');
  const [exportQuality, setExportQuality] = useState<'720p' | '1080p'>('1080p');
  const [rightsConfirmed, setRightsConfirmed] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [isSimulating, setIsSimulating] = useState(false);
  const [uploadPercent, setUploadPercent] = useState<number | null>(null);
  const [aiStageNote, setAiStageNote] = useState<string | null>(null);
  const [simStepIndex, setSimStepIndex] = useState<number>(0);
  const [createdJobId, setCreatedJobId] = useState<string | null>(null);
  const [queueNote, setQueueNote] = useState<string | null>(null);

  const [createdParts, setCreatedParts] = useState<SplitPartMeta[]>([]);
  const [activeEditJobId, setActiveEditJobId] = useState<string | null>(null);
  const [translatingPartId, setTranslatingPartId] = useState<string | null>(null);
  const [scriptFeedback, setScriptFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (projects.length > 0 && !selectedProjectId) {
      setSelectedProjectId(projects[0].id);
      setProjectMode('existing');
    }
  }, [projects, selectedProjectId]);

  const splitPreview = useMemo(
    () => (detectedDuration > 0 ? buildSplitPlan(detectedDuration) : []),
    [detectedDuration]
  );

  const activeEditJob = useMemo(
    () => jobs.find((j) => j.id === activeEditJobId) ?? null,
    [jobs, activeEditJobId]
  );

  const parsedDouyin = parseDouyinInput(douyinInput);

  const handleFileChange = (file: File | undefined) => {
    setError(null);
    if (!file) return;

    const ext = file.name.split('.').pop()?.toUpperCase();
    if (!ext || !['MP4', 'MOV', 'MKV'].includes(ext)) {
      setError('Chỉ hỗ trợ định dạng video MP4, MOV hoặc MKV.');
      return;
    }

    if (file.size > 524_288_000) {
      setError('Dung lượng video tối đa là 500 MB mỗi lần tải lên.');
      return;
    }

    if (videoObjectUrl) {
      URL.revokeObjectURL(videoObjectUrl);
    }

    const url = URL.createObjectURL(file);
    setSelectedFile(file);
    setVideoObjectUrl(url);

    if (!episodeTitle.trim()) {
      setEpisodeTitle(file.name.replace(/\.[^/.]+$/, ''));
    }

    const probeVideo = document.createElement('video');
    probeVideo.preload = 'metadata';
    probeVideo.src = url;
    probeVideo.onloadedmetadata = () => {
      const w = probeVideo.videoWidth || 1080;
      const h = probeVideo.videoHeight || 1920;
      setDetectedDuration(Math.round(probeVideo.duration || 60));
      setDetectedWidth(w);
      setDetectedHeight(h);
      setDetectedAspect(h >= w ? '9:16' : '16:9');
    };
  };

  const handleDouyinTextChange = (value: string) => {
    setDouyinInput(value);
    setError(null);
    setDouyinInfo(null);
    setDouyinNotice(null);

    const parsed = parseDouyinInput(value);
    if (parsed) {
      setDetectedAspect('9:16');
      if (!episodeTitle.trim()) {
        setEpisodeTitle(parsed.suggestedTitle);
      }
    }
  };

  const handleInspectDouyin = async () => {
    setError(null);
    setDouyinNotice(null);
    if (!parsedDouyin) {
      setError(
        'Chưa nhận diện được link Douyin hợp lệ (dạng v.douyin.com/... hoặc douyin.com/video/...).'
      );
      return;
    }

    if (!isBackendConfigured || !isSupabaseConfigured) {
      setDouyinInfo({
        cleanUrl: parsedDouyin.cleanUrl,
        canonicalUrl: parsedDouyin.cleanUrl,
        videoId: parsedDouyin.videoId,
        title: parsedDouyin.suggestedTitle,
      });
      setDouyinNotice(
        'Đã tách link Douyin từ nội dung bạn dán. Ở chế độ Demo, bấm "Bắt đầu dịch phim" để tạo tác vụ mẫu.'
      );
      return;
    }

    setInspectingDouyin(true);
    try {
      const info = await inspectDouyinLink(parsedDouyin.cleanUrl);
      setDouyinInfo(info);
      if (info.title && (!episodeTitle.trim() || episodeTitle === parsedDouyin.suggestedTitle)) {
        setEpisodeTitle(info.title.slice(0, 80));
      }
      if (info.durationSec && info.durationSec > 0) {
        setDetectedDuration(Math.round(info.durationSec));
      }
      setDouyinNotice(
        info.note ||
          (info.directPlayUrl
            ? 'Đã lấy được thông tin video trực tiếp từ Douyin.'
            : 'Đã xác thực link Douyin và trích xuất ID video. Worker tải video sẽ kéo file về khi xử lý.')
      );
    } catch (err) {
      setDouyinInfo({
        cleanUrl: parsedDouyin.cleanUrl,
        canonicalUrl: parsedDouyin.cleanUrl,
        videoId: parsedDouyin.videoId,
        title: parsedDouyin.suggestedTitle,
      });
      setDouyinNotice(
        err instanceof Error
          ? `${err.message} (Link vẫn được lưu vào hàng đợi khi bạn bấm tạo tác vụ).`
          : 'Đã tách link Douyin hợp lệ, sẵn sàng lưu vào hàng đợi.'
      );
    } finally {
      setInspectingDouyin(false);
    }
  };

  const translateSinglePart = async (
    partMeta: SplitPartMeta,
    chunk: ExtractedAudioChunk,
    glossary: GlossaryTerm[]
  ): Promise<SubtitleCue[]> => {
    setAiStageNote(
      `AI Groq Whisper đang nghe lời thoại Phần ${padTwo(partMeta.partIndex)} (${formatDuration(
        partMeta.startSec
      )}–${formatDuration(partMeta.endSec)})...`
    );
    const sttRes = await transcribeAudioChunk(
      partMeta.jobId,
      chunk.blob,
      chunk.fileName,
      0
    );

    if (sttRes.segments.length === 0) {
      return [];
    }

    setAiStageNote(
      `AI Gemini đang dịch ${sttRes.segments.length} câu thoại Phần ${padTwo(
        partMeta.partIndex
      )} sang tiếng Việt...`
    );
    const transRes = await translateJobSubtitles({
      jobId: partMeta.jobId,
      projectId: partMeta.projectId,
      cues: sttRes.segments,
      glossary: glossary.map((g) => ({
        chinese: g.chinese,
        vietnamese: g.vietnamese,
        category: g.category,
      })),
    });

    onApplyAiCues?.(partMeta.jobId, transRes.cues);
    return transRes.cues;
  };

  const handleTranslatePartClick = async (partMeta: SplitPartMeta) => {
    setError(null);
    setScriptFeedback(null);
    setActiveEditJobId(partMeta.jobId);
    setTranslatingPartId(partMeta.jobId);

    try {
      let chunk = cachedChunksByJobRef.current[partMeta.jobId];
      if (!chunk && selectedFile) {
        const sliced = await extractAudioChunksFromFile(
          selectedFile,
          (msg) => setScriptFeedback(msg),
          { startSec: partMeta.startSec, endSec: partMeta.endSec }
        );
        if (sliced[0]) {
          chunk = sliced[0];
          cachedChunksByJobRef.current[partMeta.jobId] = chunk;
        }
      }

      if (!chunk) {
        onOpenSubtitleEditor(partMeta.jobId);
        return;
      }

      const proj = projects.find((p) => p.id === partMeta.projectId);
      const cues = await translateSinglePart(partMeta, chunk, proj?.glossary ?? []);
      setScriptFeedback(
        cues.length > 0
          ? `Đã dịch xong Phần ${padTwo(partMeta.partIndex)} (${cues.length} câu). Bạn có thể sửa lại lời thoại ngay bên dưới!`
          : `Phần ${padTwo(partMeta.partIndex)} không có lời thoại tiếng Trung rõ ràng.`
      );
    } catch (err) {
      setScriptFeedback(
        err instanceof Error ? err.message : 'Không thể dịch phần này ngay lúc này.'
      );
    } finally {
      setAiStageNote(null);
      setTranslatingPartId(null);
    }
  };

  const handleStartPipeline = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setQueueNote(null);
    setScriptFeedback(null);

    if (sourceMode === 'douyin' && !parsedDouyin) {
      setError(
        'Vui lòng dán link Douyin hợp lệ (ví dụ: https://v.douyin.com/... hoặc https://www.douyin.com/video/...).'
      );
      return;
    }
    if (!episodeTitle.trim()) {
      setError('Vui lòng nhập tên tập phim.');
      return;
    }
    if (projectMode === 'new' && !newProjectTitle.trim()) {
      setError('Vui lòng nhập tên bộ phim mới.');
      return;
    }
    if (projectMode === 'existing' && !selectedProjectId) {
      setError('Vui lòng chọn hoặc tạo một bộ phim trước.');
      return;
    }
    if (!rightsConfirmed) {
      setError('Bạn cần xác nhận có quyền sử dụng, dịch và phân phối video này.');
      return;
    }

    const extRaw = selectedFile?.name.split('.').pop()?.toUpperCase();
    const fileFormat: 'MP4' | 'MOV' | 'MKV' =
      sourceMode === 'douyin'
        ? 'MP4'
        : extRaw === 'MOV' || extRaw === 'MKV'
        ? extRaw
        : 'MP4';

    const targetProject = projects.find((p) => p.id === selectedProjectId);
    const activeAspect: FilmFormat =
      sourceMode === 'douyin' ? '9:16' : detectedAspect;
    const chosenFormat: FilmFormat =
      projectMode === 'new'
        ? activeAspect
        : targetProject?.format ?? activeAspect;

    const chosenStyle =
      chosenFormat === '9:16' ? SUBTITLE_PRESETS[2].style : SUBTITLE_PRESETS[0].style;

    // 1. Douyin link flow
    if (sourceMode === 'douyin' && isSupabaseConfigured && parsedDouyin) {
      try {
        setIsSimulating(true);
        setUploadPercent(null);

        let realProjectId = selectedProjectId;
        if (projectMode === 'new') {
          const createdRes = await dbCreateProjectDetailed(
            ownerId,
            newProjectTitle.trim(),
            '',
            chosenFormat,
            'Dự án dịch phim Douyin từ link.'
          );
          if (!createdRes.project) {
            throw new Error(
              createdRes.errorMessage || 'Không tạo được dự án phim mới trên Supabase.'
            );
          }
          realProjectId = createdRes.project.id;
          onProjectCreated?.(createdRes.project);
        }

        const targetUrl = douyinInfo?.canonicalUrl || parsedDouyin.cleanUrl;
        const vidId =
          douyinInfo?.videoId || parsedDouyin.videoId || parsedDouyin.shortCode || 'video';
        const fallbackFileName = `douyin_${vidId}.mp4`;

        let jobId: string | null = null;
        let canonicalUrl = targetUrl;
        let fileName = fallbackFileName;
        let note: string | undefined;

        if (isBackendConfigured) {
          try {
            const res = await importDouyinLink({
              projectId: realProjectId,
              episodeTitle: episodeTitle.trim(),
              douyinUrl: targetUrl,
              durationSec: Math.min(
                MAX_PART_DURATION_SEC,
                detectedDuration || douyinInfo?.durationSec || 60
              ),
              exportAspect,
              verticalFillMode,
              exportQuality,
              outputMode,
              subtitleStyle: chosenStyle,
              voiceoverConfig: DEFAULT_VOICEOVER_CONFIG,
            });
            jobId = res.jobId;
            canonicalUrl = res.canonicalUrl;
            fileName = res.fileName;
            note = res.note;
          } catch (err) {
            const status = (err as Error & { status?: number }).status;
            if (status !== 404 && !(err instanceof TypeError)) {
              throw err;
            }
          }
        }

        const draftJob: EpisodeJob = {
          id: jobId ?? `job-${Date.now()}`,
          projectId: realProjectId,
          ownerId,
          episodeTitle: episodeTitle.trim(),
          fileName,
          fileFormat: 'MP4',
          fileSizeBytes: 0,
          durationSec: Math.min(
            MAX_PART_DURATION_SEC,
            detectedDuration || douyinInfo?.durationSec || 60
          ),
          sourceAspect: chosenFormat,
          exportAspect,
          verticalFillMode,
          exportQuality,
          outputMode,
          status: 'Pending',
          progressPercent: 10,
          createdAt: 'Vừa xong',
          updatedAt: 'Vừa xong',
          previewImageUrl:
            chosenFormat === '16:9'
              ? '/src/assets/images/wuxia_series_poster_1797249165173.jpg'
              : '/src/assets/images/drama_vertical_preview_1797249166059.jpg',
          sourceType: 'douyin_url',
          sourceUrl: canonicalUrl,
          subtitleStyle: chosenStyle,
          voiceoverConfig: DEFAULT_VOICEOVER_CONFIG,
          cues: [],
        };

        if (!jobId) {
          const insertedId = await dbCreateJobWithCues(draftJob);
          if (!insertedId) {
            throw new Error('Không lưu được tác vụ link Douyin vào Supabase.');
          }
          draftJob.id = insertedId;
        }

        onCreateJob(draftJob);
        setCreatedJobId(draftJob.id);
        setActiveEditJobId(draftJob.id);
        setCreatedParts([
          {
            jobId: draftJob.id,
            projectId: realProjectId,
            projectTitle:
              projectMode === 'new' ? newProjectTitle.trim() : targetProject?.title || '',
            partIndex: 1,
            startSec: 0,
            endSec: draftJob.durationSec,
          },
        ]);
        setQueueNote(
          note ||
            'Đã lưu link Douyin vào hàng đợi Supabase. Bấm "Mở Trình chỉnh sửa phụ đề" hoặc "Xuất MP4" ở Lịch sử xử lý.'
        );
        setIsSimulating(false);
      } catch (err) {
        setIsSimulating(false);
        setError(err instanceof Error ? err.message : 'Lỗi khi tạo tác vụ từ link Douyin.');
      }
      return;
    }

    // 2. Real upload flow with 3-minute auto-split into separate projects/parts
    if (sourceMode === 'upload' && isBackendConfigured && isSupabaseConfigured) {
      if (!selectedFile) {
        setError('Vui lòng chọn file video MP4, MOV hoặc MKV từ máy tính để tải lên.');
        return;
      }

      try {
        setIsSimulating(true);
        setUploadPercent(0);
        setAiStageNote('Đang chuẩn bị chia phần (tối đa 3 phút/phần) và tải video...');
        setSimStepIndex(1);

        const totalSec = Math.max(1, detectedDuration || 60);
        const plan = buildSplitPlan(totalSec);
        const totalParts = plan.length;
        const baseProjTitle =
          projectMode === 'new'
            ? newProjectTitle.trim()
            : targetProject?.title || episodeTitle.trim();
        const baseEpTitle = episodeTitle.trim();

        const part1 = plan[0];
        const part1Label =
          totalParts > 1
            ? `Phần ${padTwo(1)} (${formatDuration(part1.startSec)}–${formatDuration(
                part1.endSec
              )})`
            : '';

        let part1ProjectId = selectedProjectId;
        let part1ProjectTitle = targetProject?.title || baseProjTitle;
        let part1Glossary = targetProject?.glossary ?? [];

        if (projectMode === 'new') {
          const p1Name =
            totalParts > 1 ? `${baseProjTitle} - ${part1Label}` : baseProjTitle;
          const createdRes = await dbCreateProjectDetailed(
            ownerId,
            p1Name,
            '',
            chosenFormat,
            totalParts > 1
              ? `Phần 1/${totalParts} (${formatDuration(part1.startSec)}–${formatDuration(
                  part1.endSec
                )}) tự động chia giới hạn 3 phút.`
              : 'Dự án tạo từ trình tải video.'
          );
          if (!createdRes.project) {
            throw new Error(
              createdRes.errorMessage || 'Không tạo được dự án phim mới trên Supabase.'
            );
          }
          part1ProjectId = createdRes.project.id;
          part1ProjectTitle = createdRes.project.title;
          part1Glossary = createdRes.project.glossary;
          onProjectCreated?.(createdRes.project);
        }

        const part1EpisodeTitle =
          totalParts > 1 ? `${baseEpTitle} - ${part1Label}` : baseEpTitle;

        const { jobId: part1JobId, uploadUrl, storageKey } = await requestPresignedUpload({
          projectId: part1ProjectId,
          episodeTitle: part1EpisodeTitle,
          fileName: selectedFile.name,
          fileFormat,
          fileSizeBytes: selectedFile.size,
          durationSec: Math.round(part1.endSec - part1.startSec),
          sourceAspect: chosenFormat,
          exportAspect,
          verticalFillMode,
          exportQuality,
          outputMode,
          subtitleStyle: chosenStyle,
          voiceoverConfig: {
            ...DEFAULT_VOICEOVER_CONFIG,
            clipStartSec: part1.startSec,
            clipEndSec: part1.endSec,
            partIndex: 1,
            totalParts,
          },
        });

        await uploadFileDirectToStorage(uploadUrl, selectedFile, (pct) => {
          setUploadPercent(pct);
          setAiStageNote(`Đang tải video gốc lên Backblaze B2 (${pct}%)...`);
        });

        await markUploadComplete(part1JobId);
        await dbUpdateJobFields(part1JobId, {
          duration_sec: Math.round(part1.endSec - part1.startSec),
          voiceover_config: {
            ...DEFAULT_VOICEOVER_CONFIG,
            clipStartSec: part1.startSec,
            clipEndSec: part1.endSec,
            partIndex: 1,
            totalParts,
          },
        });

        // Cắt âm thanh thành từng phần <= 3 phút (180s)
        const audioChunks = await extractAudioChunksFromFile(
          selectedFile,
          (statusMsg) => setAiStageNote(statusMsg)
        );

        const partsMeta: SplitPartMeta[] = [
          {
            jobId: part1JobId,
            projectId: part1ProjectId,
            projectTitle: part1ProjectTitle,
            partIndex: 1,
            startSec: part1.startSec,
            endSec: part1.endSec,
          },
        ];

        const part1Job: EpisodeJob = {
          id: part1JobId,
          projectId: part1ProjectId,
          ownerId,
          episodeTitle: part1EpisodeTitle,
          fileName: selectedFile.name,
          fileFormat,
          fileSizeBytes: selectedFile.size,
          durationSec: Math.round(part1.endSec - part1.startSec),
          sourceAspect: chosenFormat,
          exportAspect,
          verticalFillMode,
          exportQuality,
          outputMode,
          status: 'Pending',
          progressPercent: 15,
          createdAt: 'Vừa xong',
          updatedAt: 'Vừa xong',
          previewImageUrl:
            chosenFormat === '16:9'
              ? '/src/assets/images/wuxia_series_poster_1797249165173.jpg'
              : '/src/assets/images/drama_vertical_preview_1797249166059.jpg',
          localVideoUrl: videoObjectUrl ?? undefined,
          sourceType: 'upload',
          inputStorageKey: storageKey,
          clipStartSec: part1.startSec,
          clipEndSec: part1.endSec,
          partIndex: 1,
          totalParts,
          subtitleStyle: chosenStyle,
          voiceoverConfig: {
            ...DEFAULT_VOICEOVER_CONFIG,
            clipStartSec: part1.startSec,
            clipEndSec: part1.endSec,
            partIndex: 1,
            totalParts,
          },
          cues: [],
        };

        if (audioChunks[0]) {
          cachedChunksByJobRef.current[part1JobId] = audioChunks[0];
        }

        // Tạo các dự án/phần 2..N nếu video dài hơn 3 phút
        const extraJobs: EpisodeJob[] = [];
        for (let i = 1; i < plan.length; i += 1) {
          const p = plan[i];
          const pLabel = `Phần ${padTwo(p.partIndex)} (${formatDuration(
            p.startSec
          )}–${formatDuration(p.endSec)})`;
          const pProjTitle = `${baseProjTitle} - ${pLabel}`;
          setAiStageNote(
            `Đang tạo dự án tự động ${pLabel} (${i + 1}/${totalParts})...`
          );

          const pProjRes = await dbCreateProjectDetailed(
            ownerId,
            pProjTitle,
            '',
            chosenFormat,
            `Phần ${p.partIndex}/${totalParts} (${formatDuration(
              p.startSec
            )}–${formatDuration(p.endSec)}) tự động chia giới hạn 3 phút.`
          );
          if (!pProjRes.project) {
            throw new Error(
              pProjRes.errorMessage || `Không tạo được dự án ${pProjTitle}.`
            );
          }
          onProjectCreated?.(pProjRes.project);

          const pEpTitle = `${baseEpTitle} - ${pLabel}`;
          const draftPartJob: EpisodeJob = {
            id: `job-temp-${p.partIndex}`,
            projectId: pProjRes.project.id,
            ownerId,
            episodeTitle: pEpTitle,
            fileName: selectedFile.name,
            fileFormat,
            fileSizeBytes: selectedFile.size,
            durationSec: Math.round(p.endSec - p.startSec),
            sourceAspect: chosenFormat,
            exportAspect,
            verticalFillMode,
            exportQuality,
            outputMode,
            status: 'Pending',
            progressPercent: 15,
            createdAt: 'Vừa xong',
            updatedAt: 'Vừa xong',
            previewImageUrl: part1Job.previewImageUrl,
            localVideoUrl: videoObjectUrl ?? undefined,
            sourceType: 'upload',
            inputStorageKey: storageKey,
            clipStartSec: p.startSec,
            clipEndSec: p.endSec,
            partIndex: p.partIndex,
            totalParts,
            subtitleStyle: chosenStyle,
            voiceoverConfig: {
              ...DEFAULT_VOICEOVER_CONFIG,
              clipStartSec: p.startSec,
              clipEndSec: p.endSec,
              partIndex: p.partIndex,
              totalParts,
            },
            cues: [],
          };

          const createdPartJobId = await dbCreateJobWithCues(draftPartJob);
          if (createdPartJobId) {
            draftPartJob.id = createdPartJobId;
            extraJobs.push(draftPartJob);
            partsMeta.push({
              jobId: createdPartJobId,
              projectId: pProjRes.project.id,
              projectTitle: pProjTitle,
              partIndex: p.partIndex,
              startSec: p.startSec,
              endSec: p.endSec,
            });
            if (audioChunks[i]) {
              cachedChunksByJobRef.current[createdPartJobId] = audioChunks[i];
            }
          }
        }

        // Thêm các job vào state (extraJobs trước để Phần 1 nổi lên đầu)
        for (const ej of [...extraJobs].reverse()) {
          onCreateJob(ej);
        }
        onCreateJob(part1Job);

        // Dịch ngay Phần 01 (giới hạn 3 phút) để hiện chữ sửa lời thoại luôn
        let finalNote =
          totalParts > 1
            ? `Đã chia video thành ${totalParts} dự án/phần nhỏ (mỗi phần tối đa 3 phút).`
            : 'Đã tải video lên Backblaze B2 thành công.';

        if (audioChunks[0]) {
          try {
            const p1Cues = await translateSinglePart(
              partsMeta[0],
              audioChunks[0],
              part1Glossary
            );
            if (p1Cues.length > 0) {
              part1Job.cues = p1Cues;
              part1Job.status = 'Completed';
              part1Job.progressPercent = 100;
              finalNote =
                totalParts > 1
                  ? `Đã chia thành ${totalParts} dự án (≤ 3 phút/phần) và dịch xong Phần 01 (${p1Cues.length} câu)! Bạn sửa lời thoại ngay bên dưới hoặc bấm "Dịch AI phần này" cho Phần 02, 03...`
                  : `Hoàn tất AI Vietsub (${p1Cues.length} câu)! Bạn có thể xem và sửa trực tiếp lời thoại ngay bên dưới.`;
            } else {
              finalNote =
                'Video đã tải lên thành công nhưng AI không nghe thấy lời thoại tiếng Trung rõ ràng ở Phần 01.';
            }
          } catch (aiErr) {
            const msg =
              aiErr instanceof Error ? aiErr.message : 'Chưa thể chạy AI tự động.';
            finalNote = `Đã tải video và chia ${totalParts} phần thành công. Bước dịch AI Phần 01 gặp lỗi: ${msg}`;
          }
        }

        setCreatedParts(partsMeta);
        setCreatedJobId(part1JobId);
        setActiveEditJobId(part1JobId);
        setQueueNote(finalNote);
        setAiStageNote(null);
        setSimStepIndex(0);
        setIsSimulating(false);
      } catch (err) {
        setIsSimulating(false);
        setUploadPercent(null);
        setAiStageNote(null);
        setError(err instanceof Error ? err.message : 'Lỗi khi tải video lên.');
      }
      return;
    }

    // 3. Demo fallback flow (cũng hỗ trợ chia phần 3 phút & hiện chữ sửa lời thoại)
    const demoDuration = Math.max(60, detectedDuration || 95);
    const plan = buildSplitPlan(demoDuration);
    const totalParts = plan.length;
    const isDouyin = sourceMode === 'douyin';
    const baseProjTitle =
      projectMode === 'new'
        ? newProjectTitle.trim()
        : targetProject?.title || episodeTitle.trim();

    const demoPartsMeta: SplitPartMeta[] = [];
    for (let idx = 0; idx < plan.length; idx += 1) {
      const p = plan[idx];
      const partJobId = `job-${Date.now()}-${p.partIndex}`;
      const partProjId =
        idx === 0 && projectMode === 'existing'
          ? selectedProjectId
          : `proj-${Date.now()}-${p.partIndex}`;
      const pLabel =
        totalParts > 1
          ? `Phần ${padTwo(p.partIndex)} (${formatDuration(p.startSec)}–${formatDuration(
              p.endSec
            )})`
          : '';
      const projTitleForPart =
        totalParts > 1 ? `${baseProjTitle} - ${pLabel}` : baseProjTitle;

      const sampleCues: SubtitleCue[] =
        idx === 0
          ? [
              {
                id: `cue-${Date.now()}-1`,
                index: 1,
                startSec: 0.5,
                endSec: 4.5,
                chineseText: '今天无论如何，我都要把话说清楚。',
                vietnameseText: 'Hôm nay dù thế nào đi nữa, tôi cũng phải nói cho rõ ràng.',
                speaker: 'male',
                characterName: 'Nam chính',
              },
              {
                id: `cue-${Date.now()}-2`,
                index: 2,
                startSec: 4.9,
                endSec: 9.2,
                chineseText: '你以为事情真的像你说的那么简单吗？',
                vietnameseText: 'Anh nghĩ mọi chuyện thật sự đơn giản như lời anh nói sao?',
                speaker: 'female',
                characterName: 'Nữ chính',
              },
              {
                id: `cue-${Date.now()}-3`,
                index: 3,
                startSec: 9.6,
                endSec: 14.0,
                chineseText: '给我一点时间，我会证明给你看。',
                vietnameseText: 'Cho anh thêm chút thời gian, anh sẽ chứng minh cho em thấy.',
                speaker: 'male',
                characterName: 'Nam chính',
              },
            ]
          : [];

      const newJob: EpisodeJob = {
        id: partJobId,
        projectId: partProjId,
        ownerId,
        episodeTitle: totalParts > 1 ? `${episodeTitle.trim()} - ${pLabel}` : episodeTitle.trim(),
        fileName: isDouyin
          ? 'douyin_video.mp4'
          : selectedFile?.name ?? `${episodeTitle.trim().toLowerCase().replace(/\s+/g, '_')}.mp4`,
        fileFormat,
        fileSizeBytes: isDouyin ? 0 : selectedFile?.size ?? 42_500_000,
        durationSec: p.endSec - p.startSec,
        sourceAspect: chosenFormat,
        exportAspect,
        verticalFillMode,
        exportQuality,
        outputMode,
        status: idx === 0 ? 'Completed' : 'Pending',
        progressPercent: idx === 0 ? 100 : 10,
        createdAt: 'Vừa xong',
        updatedAt: 'Vừa xong',
        previewImageUrl:
          chosenFormat === '16:9'
            ? '/src/assets/images/wuxia_series_poster_1797249165173.jpg'
            : '/src/assets/images/drama_vertical_preview_1797249166059.jpg',
        localVideoUrl: isDouyin ? undefined : videoObjectUrl ?? undefined,
        sourceType: isDouyin ? 'douyin_url' : 'upload',
        sourceUrl: isDouyin ? parsedDouyin?.cleanUrl : undefined,
        clipStartSec: p.startSec,
        clipEndSec: p.endSec,
        partIndex: p.partIndex,
        totalParts,
        subtitleStyle: chosenStyle,
        voiceoverConfig: DEFAULT_VOICEOVER_CONFIG,
        cues: sampleCues,
      };

      onCreateJob(
        newJob,
        idx === 0 && projectMode === 'existing' ? undefined : projTitleForPart,
        chosenFormat
      );

      demoPartsMeta.push({
        jobId: partJobId,
        projectId: partProjId,
        projectTitle: projTitleForPart,
        partIndex: p.partIndex,
        startSec: p.startSec,
        endSec: p.endSec,
      });
    }

    setCreatedParts(demoPartsMeta);
    setCreatedJobId(demoPartsMeta[0].jobId);
    setActiveEditJobId(demoPartsMeta[0].jobId);
    setIsSimulating(true);
    setSimStepIndex(0);

    let step = 0;
    const timer = window.setInterval(() => {
      step += 1;
      if (step >= JOB_PIPELINE_STEPS.length - 1) {
        setSimStepIndex(JOB_PIPELINE_STEPS.length - 1);
        setIsSimulating(false);
        window.clearInterval(timer);
      } else {
        setSimStepIndex(step);
      }
    }, 350);
  };

  const handleInlineCueChange = (cueId: string, patch: Partial<SubtitleCue>) => {
    if (!activeEditJob) return;
    const next = activeEditJob.cues.map((c) =>
      c.id === cueId ? { ...c, ...patch } : c
    );
    onUpdateCues(activeEditJob.id, next);
    setScriptFeedback('Đã tự động lưu lời thoại vừa sửa.');
  };

  const handleInlineAddCue = () => {
    if (!activeEditJob) return;
    const lastEnd = activeEditJob.cues.length
      ? activeEditJob.cues[activeEditJob.cues.length - 1].endSec
      : 0;
    const newCue: SubtitleCue = {
      id: `cue-${Date.now()}`,
      index: activeEditJob.cues.length + 1,
      startSec: Number((lastEnd + 0.3).toFixed(1)),
      endSec: Number((lastEnd + 4.0).toFixed(1)),
      chineseText: '新台词...',
      vietnameseText: 'Lời thoại mới...',
      speaker: 'male',
      characterName: 'Nhân vật',
    };
    onUpdateCues(activeEditJob.id, [...activeEditJob.cues, newCue]);
    setScriptFeedback('Đã thêm câu thoại mới và lưu tự động.');
  };

  const handleInlineDeleteCue = (cueId: string) => {
    if (!activeEditJob) return;
    const next = activeEditJob.cues
      .filter((c) => c.id !== cueId)
      .map((c, idx) => ({ ...c, index: idx + 1 }));
    onUpdateCues(activeEditJob.id, next);
    setScriptFeedback('Đã xóa câu thoại.');
  };

  return (
    <div className="max-w-5xl space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold text-slate-50">
          Dịch video mới
        </h1>
        <p className="text-sm text-slate-400 mt-1">
          Giới hạn tối đa 3 phút mỗi phần dịch. Video dài hơn 3 phút sẽ tự cắt chia thành nhiều dự án nhỏ và hiện ngay chữ để bạn sửa lời thoại.
        </p>
      </div>

      <div className="flex items-start gap-3 p-4 rounded-xl bg-blue-950/30 border border-blue-800/50 text-xs text-blue-200">
        <Info className="h-4 w-4 text-blue-400 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <div>
            <strong>Cơ chế chia phần 3 phút:</strong> Mỗi phần dịch giới hạn tối đa{' '}
            <strong className="text-white">3 phút (180 giây)</strong> để AI tách thoại tiếng Trung chuẩn xác và không vượt hạn mức miễn phí.
          </div>
          {isBackendConfigured ? (
            <div className="text-blue-300/90">
              Đã kết nối Backend thật (Backblaze B2 + Groq Whisper + Gemini). Tải video lên xong, lời thoại sẽ hiện ngay bên dưới để bạn sửa trực tiếp!
            </div>
          ) : (
            <div className="text-blue-300/90">
              Đang chạy chế độ Demo giao diện (hỗ trợ chia phần 3 phút và sửa lời thoại trực tiếp).
            </div>
          )}
        </div>
      </div>

      <form onSubmit={handleStartPipeline} className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 space-y-5">
          <div className="p-5 bg-[#0D1224] border border-slate-800/80 rounded-xl space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-display text-base font-semibold text-slate-100">
                1. Chọn nguồn video tiếng Trung
              </h2>

              <div className="flex gap-1 p-1 bg-[#070913] border border-slate-800 rounded-lg">
                <button
                  type="button"
                  onClick={() => {
                    setSourceMode('upload');
                    setError(null);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                    sourceMode === 'upload'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <UploadCloud className="h-3.5 w-3.5" />
                  <span>Tải từ máy</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSourceMode('douyin');
                    setDetectedAspect('9:16');
                    setError(null);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                    sourceMode === 'douyin'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Link2 className="h-3.5 w-3.5" />
                  <span>Dán link Douyin</span>
                </button>
              </div>
            </div>

            {sourceMode === 'upload' ? (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="video/mp4,video/quicktime,video/x-matroska,.mp4,.mov,.mkv"
                  className="hidden"
                  onChange={(e) => handleFileChange(e.target.files?.[0])}
                />

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    handleFileChange(e.dataTransfer.files?.[0]);
                  }}
                  className="w-full p-6 border border-dashed border-slate-700 hover:border-blue-500/70 bg-[#070913] rounded-xl flex flex-col items-center justify-center gap-2 text-center transition-colors"
                >
                  <UploadCloud className="h-8 w-8 text-blue-400" />
                  <div className="text-sm font-medium text-slate-200">
                    {selectedFile
                      ? selectedFile.name
                      : 'Nhấn để chọn video hoặc kéo thả vào đây'}
                  </div>
                  <div className="text-xs text-slate-500">
                    Giới hạn 3 phút/phần · Tự động cắt chia nhỏ nếu phim dài hơn 3 phút · MP4, MOV, MKV (tối đa 500 MB)
                  </div>
                </button>

                {selectedFile && (
                  <div className="space-y-2.5 pt-1">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-300 font-mono">
                      <span className="inline-flex items-center gap-1.5 text-emerald-300">
                        <FileVideo className="h-3.5 w-3.5" />
                        Đã đọc metadata thực
                      </span>
                      <span>Dung lượng: {formatBytes(selectedFile.size)}</span>
                      <span>Thời lượng: {formatDuration(detectedDuration)}</span>
                      <span>
                        Kích thước: {detectedWidth}×{detectedHeight} ({detectedAspect})
                      </span>
                    </div>

                    {splitPreview.length > 1 && (
                      <div className="p-3.5 rounded-lg bg-violet-950/30 border border-violet-700/40 text-xs space-y-2">
                        <div className="flex items-center gap-2 font-semibold text-violet-200">
                          <Scissors className="h-3.5 w-3.5 text-violet-400 shrink-0" />
                          <span>
                            Video dài {formatDuration(detectedDuration)} (&gt; 3 phút) → Tự động chia thành {splitPreview.length} dự án/phần nhỏ:
                          </span>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 font-mono text-[11px] text-slate-300">
                          {splitPreview.map((sp) => (
                            <div
                              key={sp.partIndex}
                              className="px-2.5 py-1.5 rounded bg-[#070913] border border-slate-800"
                            >
                              Phần {padTwo(sp.partIndex)}: {formatDuration(sp.startSec)} –{' '}
                              {formatDuration(sp.endSec)}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {uploadPercent !== null && (
                  <div className="space-y-1.5 pt-1">
                    <div className="flex justify-between text-xs font-mono">
                      <span className="text-blue-300">Đang tải lên Backblaze B2...</span>
                      <span className="text-slate-200">{uploadPercent}%</span>
                    </div>
                    <div className="h-2 w-full bg-[#070913] rounded-full overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-blue-600 to-violet-500 transition-all"
                        style={{ width: `${uploadPercent}%` }}
                      />
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Link video Douyin hoặc toàn bộ đoạn chia sẻ từ app Douyin
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <textarea
                      rows={3}
                      value={douyinInput}
                      onChange={(e) => handleDouyinTextChange(e.target.value)}
                      placeholder="Ví dụ: https://v.douyin.com/iRNBxxxx/ hoặc https://www.douyin.com/video/7456... hoặc dán nguyên đoạn copy từ app Douyin"
                      className="flex-1 px-3 py-2.5 text-sm bg-[#070913] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs text-slate-400">
                    {parsedDouyin ? (
                      <span className="text-emerald-300 font-mono">
                        Đã nhận diện link: {parsedDouyin.cleanUrl}
                        {parsedDouyin.videoId ? ` (ID: ${parsedDouyin.videoId})` : ''}
                      </span>
                    ) : (
                      <span>
                        Hỗ trợ link ngắn <code className="text-slate-300">v.douyin.com</code> và link web <code className="text-slate-300">douyin.com/video/...</code>
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={!parsedDouyin || inspectingDouyin}
                    onClick={handleInspectDouyin}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-100 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <Search className="h-3.5 w-3.5" />
                    <span>{inspectingDouyin ? 'Đang kiểm tra...' : 'Kiểm tra link'}</span>
                  </button>
                </div>

                {(douyinInfo || douyinNotice) && (
                  <div className="p-3.5 rounded-lg bg-[#070913] border border-slate-800 text-xs space-y-1.5">
                    {douyinInfo && (
                      <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-slate-300">
                        <span>Link chuẩn: {douyinInfo.canonicalUrl}</span>
                        {douyinInfo.videoId && <span>ID: {douyinInfo.videoId}</span>}
                        <span>Khung hình: 9:16</span>
                      </div>
                    )}
                    {douyinNotice && (
                      <p className="text-slate-400 leading-relaxed">{douyinNotice}</p>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="p-5 bg-[#0D1224] border border-slate-800/80 rounded-xl space-y-4">
            <h2 className="font-display text-base font-semibold text-slate-100">
              2. Thông tin phim & Ngôn ngữ
            </h2>

            <div className="flex gap-2 p-1 bg-[#070913] border border-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => setProjectMode('existing')}
                className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors ${
                  projectMode === 'existing'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Thêm vào phim có sẵn
              </button>
              <button
                type="button"
                onClick={() => setProjectMode('new')}
                className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors ${
                  projectMode === 'new'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Tạo bộ phim mới
              </button>
            </div>

            {projectMode === 'existing' ? (
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Chọn bộ phim
                </label>
                <select
                  value={selectedProjectId}
                  onChange={(e) => setSelectedProjectId(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm bg-[#070913] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
                >
                  {projects.length === 0 && (
                    <option value="">Chưa có phim — hãy chọn &ldquo;Tạo bộ phim mới&rdquo;</option>
                  )}
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title} ({p.format})
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Tên bộ phim mới
                </label>
                <input
                  type="text"
                  value={newProjectTitle}
                  onChange={(e) => setNewProjectTitle(e.target.value)}
                  placeholder="Ví dụ: Hoa Rơi Đêm Trường An"
                  className="w-full px-3 py-2.5 text-sm bg-[#070913] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Tên tập phim
              </label>
              <input
                type="text"
                value={episodeTitle}
                onChange={(e) => setEpisodeTitle(e.target.value)}
                placeholder="Ví dụ: Tập 01 — Lời hẹn dưới mưa"
                className="w-full px-3 py-2.5 text-sm bg-[#070913] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Ngôn ngữ gốc
                </label>
                <input
                  type="text"
                  readOnly
                  value="Tiếng Trung (Phổ thông)"
                  className="w-full px-3 py-2.5 text-sm bg-[#070913]/60 border border-slate-800 rounded-lg text-slate-400"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Ngôn ngữ đầu ra
                </label>
                <input
                  type="text"
                  readOnly
                  value="Tiếng Việt"
                  className="w-full px-3 py-2.5 text-sm bg-[#070913]/60 border border-slate-800 rounded-lg text-slate-400"
                />
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5 space-y-5">
          <div className="p-5 bg-[#0D1224] border border-slate-800/80 rounded-xl space-y-4">
            <h2 className="font-display text-base font-semibold text-slate-100">
              3. Chế độ xử lý & Khung hình xuất
            </h2>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-2">
                Chế độ đầu ra
              </label>
              <div className="space-y-2">
                {(
                  [
                    { id: 'vietsub', title: 'Chỉ xuất Vietsub', desc: 'Tạo file SRT/ASS và gắn phụ đề vào MP4' },
                    { id: 'voiceover', title: 'Chỉ thuyết minh tiếng Việt', desc: 'Đọc giọng Nam/Nữ, tự giảm tiếng thoại gốc' },
                    { id: 'both', title: 'Cả Vietsub và Thuyết minh', desc: 'Đầy đủ phụ đề + lồng tiếng tiếng Việt' },
                  ] as const
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => setOutputMode(mode.id)}
                    className={`w-full text-left p-3 rounded-lg border transition-colors ${
                      outputMode === mode.id
                        ? 'bg-blue-600/15 border-blue-500/60 text-slate-100'
                        : 'bg-[#070913] border-slate-800 text-slate-400 hover:border-slate-700'
                    }`}
                  >
                    <div className="text-xs font-semibold">{mode.title}</div>
                    <div className="text-xs text-slate-400 mt-0.5">{mode.desc}</div>
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Tỷ lệ khung hình xuất
                </label>
                <select
                  value={exportAspect}
                  onChange={(e) => setExportAspect(e.target.value as ExportAspect)}
                  className="w-full px-3 py-2 text-xs bg-[#070913] border border-slate-800 rounded-lg text-slate-100"
                >
                  <option value="original">Giữ nguyên tỷ lệ gốc</option>
                  <option value="9:16">9:16 (TikTok / Shorts)</option>
                  <option value="16:9">16:9 (Phim bộ ngang)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Chất lượng MP4
                </label>
                <select
                  value={exportQuality}
                  onChange={(e) => setExportQuality(e.target.value as '720p' | '1080p')}
                  className="w-full px-3 py-2 text-xs bg-[#070913] border border-slate-800 rounded-lg text-slate-100"
                >
                  <option value="720p">720p HD (Tiết kiệm Worker)</option>
                  <option value="1080p">1080p Full HD</option>
                </select>
              </div>
            </div>

            {(exportAspect === '9:16' || detectedAspect === '9:16' || sourceMode === 'douyin') && (
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Xử lý khung hình dọc 9:16 (Không làm méo hình)
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setVerticalFillMode('blur')}
                    className={`py-2 px-3 text-xs rounded-lg border transition-colors ${
                      verticalFillMode === 'blur'
                        ? 'bg-violet-600/20 border-violet-500 text-violet-200'
                        : 'bg-[#070913] border-slate-800 text-slate-400'
                    }`}
                  >
                    Thêm nền mờ 2 đầu
                  </button>
                  <button
                    type="button"
                    onClick={() => setVerticalFillMode('crop')}
                    className={`py-2 px-3 text-xs rounded-lg border transition-colors ${
                      verticalFillMode === 'crop'
                        ? 'bg-violet-600/20 border-violet-500 text-violet-200'
                        : 'bg-[#070913] border-slate-800 text-slate-400'
                    }`}
                  >
                    Crop trung tâm
                  </button>
                </div>
              </div>
            )}

            <label className="flex items-start gap-2.5 pt-2 cursor-pointer">
              <input
                type="checkbox"
                checked={rightsConfirmed}
                onChange={(e) => setRightsConfirmed(e.target.checked)}
                className="mt-0.5 rounded border-slate-700 bg-[#070913] text-blue-600 focus:ring-blue-500"
              />
              <span className="text-xs text-slate-300 leading-relaxed">
                Tôi xác nhận mình có quyền hợp pháp để sử dụng, dịch thuật và phân phối video này.
              </span>
            </label>

            {error && (
              <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={isSimulating}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-60 rounded-lg transition-colors"
            >
              <Play className="h-4 w-4" />
              <span>
                {isSimulating
                  ? sourceMode === 'douyin'
                    ? 'Đang gửi link Douyin vào hàng đợi...'
                    : isBackendConfigured
                    ? aiStageNote || 'Đang xử lý chia phần & dịch AI...'
                    : 'Đang chạy mô phỏng...'
                  : sourceMode === 'douyin'
                  ? isSupabaseConfigured
                    ? 'Lưu link Douyin & Đưa vào hàng đợi'
                    : 'Tạo tác vụ từ link Douyin (Demo)'
                  : splitPreview.length > 1
                  ? `Chia ${splitPreview.length} phần (≤3p) & Dịch ngay Phần 01`
                  : isBackendConfigured
                  ? 'Tải lên & Dịch AI ngay'
                  : 'Bắt đầu dịch phim (Demo)'}
              </span>
            </button>
          </div>

          {(isSimulating || createdJobId) && (
            <div className="p-5 bg-[#0D1224] border border-slate-800/80 rounded-xl space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-200">
                  {isSupabaseConfigured && (isBackendConfigured || sourceMode === 'douyin')
                    ? 'Tiến trình xử lý thực tế (Cloud + AI)'
                    : 'Tiến độ xử lý'}
                </span>
                <span className="font-mono text-xs text-blue-400">
                  {isSupabaseConfigured && (isBackendConfigured || sourceMode === 'douyin')
                    ? isSimulating
                      ? aiStageNote || `${uploadPercent ?? 0}%`
                      : sourceMode === 'douyin'
                      ? 'Đã vào hàng đợi'
                      : 'Hoàn tất'
                    : `${Math.round(((simStepIndex + 1) / JOB_PIPELINE_STEPS.length) * 100)}%`}
                </span>
              </div>

              {queueNote && (
                <p className="text-xs text-slate-300 leading-relaxed">{queueNote}</p>
              )}

              {!(isSupabaseConfigured && (isBackendConfigured || sourceMode === 'douyin')) && (
                <div className="space-y-1.5">
                  {JOB_PIPELINE_STEPS.map((step, idx) => {
                    const done = idx <= simStepIndex;
                    return (
                      <div
                        key={step}
                        className={`flex items-center justify-between text-xs py-1 ${
                          done ? 'text-slate-100' : 'text-slate-500'
                        }`}
                      >
                        <span>{JOB_STATUS_LABELS[step]}</span>
                        <span className="font-mono">{done ? 'Xong' : 'Chờ'}</span>
                      </div>
                    );
                  })}
                </div>
              )}

              {!isSimulating && activeEditJob && (
                <button
                  type="button"
                  onClick={() => onOpenSubtitleEditor(activeEditJob.id)}
                  className="w-full mt-2 inline-flex items-center justify-center gap-2 py-2 px-3 text-xs font-medium text-emerald-200 bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 rounded-lg transition-colors"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  <span>Mở Trình chỉnh sửa video & Xuất MP4</span>
                </button>
              )}
            </div>
          )}
        </div>
      </form>

      {/* Kết quả chia dự án 3 phút & Sửa lời thoại trực tiếp ngay trên trang Dịch */}
      {createdParts.length > 0 && (
        <div className="bg-[#0D1224] border border-slate-800/80 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-100">
                Lời thoại đã dịch — Xem & Sửa trực tiếp
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                {createdParts.length > 1
                  ? `Phim đã được chia thành ${createdParts.length} dự án nhỏ (mỗi phần tối đa 3 phút). Chọn từng phần để xem hoặc sửa lời thoại.`
                  : 'Mọi chỉnh sửa chữ tiếng Trung / tiếng Việt bên dưới đều được lưu tự động.'}
              </p>
            </div>

            {activeEditJob && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleInlineAddCue}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-300 bg-blue-600/15 hover:bg-blue-600/25 border border-blue-500/30 rounded-lg"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Thêm câu</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const srt = generateSRT(activeEditJob.cues);
                    downloadTextFile(
                      `${activeEditJob.fileName.replace(/\.[^/.]+$/, '')}_p${
                        activeEditJob.partIndex ?? 1
                      }.srt`,
                      srt
                    );
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 rounded-lg"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Tải .SRT</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const ass = generateASS(
                      activeEditJob.cues,
                      activeEditJob.subtitleStyle,
                      activeEditJob.episodeTitle
                    );
                    downloadTextFile(
                      `${activeEditJob.fileName.replace(/\.[^/.]+$/, '')}_p${
                        activeEditJob.partIndex ?? 1
                      }.ass`,
                      ass
                    );
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 rounded-lg"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Tải .ASS</span>
                </button>
              </div>
            )}
          </div>

          {createdParts.length > 1 && (
            <div className="px-5 py-3 border-b border-slate-800/80 bg-[#070913]/60 flex flex-wrap gap-2">
              {createdParts.map((part) => {
                const jobRow = jobs.find((j) => j.id === part.jobId);
                const cueCount = jobRow?.cues.length ?? 0;
                const isSelected = activeEditJobId === part.jobId;
                const isTranslatingThis = translatingPartId === part.jobId;
                return (
                  <div
                    key={part.jobId}
                    className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-xs transition-colors ${
                      isSelected
                        ? 'bg-blue-600/15 border-blue-500 text-slate-100'
                        : 'bg-[#0D1224] border-slate-800 text-slate-300'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setActiveEditJobId(part.jobId)}
                      className="text-left font-medium hover:text-blue-300"
                    >
                      Phần {padTwo(part.partIndex)} ({formatDuration(part.startSec)}–
                      {formatDuration(part.endSec)}) ·{' '}
                      <span className="font-mono text-slate-400">
                        {cueCount > 0 ? `${cueCount} câu` : 'Chờ dịch'}
                      </span>
                    </button>

                    {cueCount === 0 && isBackendConfigured && (
                      <button
                        type="button"
                        disabled={Boolean(translatingPartId)}
                        onClick={() => void handleTranslatePartClick(part)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-violet-200 bg-violet-600/30 hover:bg-violet-600/45 border border-violet-500/40 rounded disabled:opacity-50"
                      >
                        <Sparkles className="h-3 w-3" />
                        <span>{isTranslatingThis ? 'Đang dịch...' : 'Dịch AI'}</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {scriptFeedback && (
            <div className="mx-5 mt-4 p-3 rounded-lg bg-blue-950/35 border border-blue-700/50 text-xs text-blue-200">
              {scriptFeedback}
            </div>
          )}

          {activeEditJob ? (
            <div className="divide-y divide-slate-800/70 max-h-[540px] overflow-y-auto">
              {activeEditJob.cues.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-400 space-y-3">
                  <p>
                    Phần này chưa dịch lời thoại ({activeEditJob.episodeTitle}).
                  </p>
                  {(() => {
                    const matchedPart = createdParts.find(
                      (p) => p.jobId === activeEditJob.id
                    );
                    if (matchedPart && isBackendConfigured) {
                      return (
                        <button
                          type="button"
                          disabled={Boolean(translatingPartId)}
                          onClick={() => void handleTranslatePartClick(matchedPart)}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-violet-600 hover:bg-violet-500 disabled:opacity-60 rounded-lg"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          <span>
                            {translatingPartId === matchedPart.jobId
                              ? aiStageNote || 'Đang dịch phần 3 phút...'
                              : `Dịch AI Phần ${padTwo(matchedPart.partIndex)} (≤ 3 phút)`}
                          </span>
                        </button>
                      );
                    }
                    return null;
                  })()}
                </div>
              ) : (
                activeEditJob.cues.map((cue, idx) => (
                  <div key={cue.id} className="p-4 space-y-2.5 hover:bg-slate-800/15">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-xs text-blue-400">
                        Câu #{idx + 1} · {cue.startSec.toFixed(1)}s – {cue.endSec.toFixed(1)}s
                      </span>

                      <div className="flex items-center gap-2">
                        <select
                          value={cue.speaker}
                          onChange={(e) =>
                            handleInlineCueChange(cue.id, {
                              speaker: e.target.value as SpeakerRole,
                            })
                          }
                          className="px-2.5 py-1 text-xs bg-[#070913] border border-slate-800 rounded text-slate-200"
                        >
                          <option value="male">Giọng Nam</option>
                          <option value="female">Giọng Nữ</option>
                          <option value="narrator">Người dẫn</option>
                        </select>

                        <button
                          type="button"
                          onClick={() => handleInlineDeleteCue(cue.id)}
                          aria-label="Xóa câu thoại"
                          className="p-1.5 text-slate-500 hover:text-rose-400 rounded"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <div className="text-[11px] text-slate-500 mb-1">Tiếng Trung gốc</div>
                        <input
                          type="text"
                          value={cue.chineseText}
                          onChange={(e) =>
                            handleInlineCueChange(cue.id, {
                              chineseText: e.target.value,
                            })
                          }
                          className="w-full px-3 py-2 text-xs bg-[#070913] border border-slate-800 rounded-lg text-slate-300 focus:outline-none focus:border-blue-500"
                        />
                      </div>
                      <div>
                        <div className="text-[11px] text-blue-400 mb-1">
                          Lời thoại tiếng Việt (Sửa trực tiếp)
                        </div>
                        <textarea
                          rows={2}
                          value={cue.vietnameseText}
                          onChange={(e) =>
                            handleInlineCueChange(cue.id, {
                              vietnameseText: e.target.value,
                            })
                          }
                          className="w-full px-3 py-2 text-sm bg-[#070913] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
                        />
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
};
