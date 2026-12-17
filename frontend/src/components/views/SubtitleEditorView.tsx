import React, { useEffect, useRef, useState } from 'react';
import {
  Download,
  Film,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  Video,
} from 'lucide-react';
import {
  formatDuration,
  generateASS,
  generateSRT,
  downloadTextFile,
  SUBTITLE_PRESETS,
} from '../../data/demoData';
import { extractAudioChunksFromFile } from '../../services/audioExtractor';
import {
  getProtectedDownloadUrl,
  isBackendConfigured,
  requestRenderJob,
  transcribeAudioChunk,
  TranscribedSegment,
  transcribeJobFromStorage,
  translateJobSubtitles,
} from '../../services/backendApi';
import {
  EpisodeJob,
  ExportAspect,
  Project,
  SubtitleCue,
  SubtitleStyleConfig,
} from '../../types/translator';

interface SubtitleEditorViewProps {
  jobs: EpisodeJob[];
  projects: Project[];
  selectedJobId: string;
  onSelectJob: (jobId: string) => void;
  onUpdateCues: (jobId: string, cues: SubtitleCue[]) => void;
  onApplyAiCues?: (jobId: string, cues: SubtitleCue[]) => void;
  onJobStatusChanged?: (jobId: string, status: EpisodeJob['status']) => void;
  onUpdateStyle: (jobId: string, style: SubtitleStyleConfig) => void;
  onUpdateExportSettings: (
    jobId: string,
    exportAspect: ExportAspect,
    verticalFillMode: 'crop' | 'blur'
  ) => void;
}

export const SubtitleEditorView: React.FC<SubtitleEditorViewProps> = ({
  jobs,
  projects,
  selectedJobId,
  onSelectJob,
  onUpdateCues,
  onApplyAiCues,
  onJobStatusChanged,
  onUpdateStyle,
  onUpdateExportSettings,
}) => {
  const job = jobs.find((j) => j.id === selectedJobId) ?? jobs[0];
  const project = projects.find((p) => p.id === job?.projectId);

  const videoRef = useRef<HTMLVideoElement>(null);
  const localAudioInputRef = useRef<HTMLInputElement>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(1.2);
  const [rightTab, setRightTab] = useState<'cues' | 'style'>('cues');
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [remoteVideoUrl, setRemoteVideoUrl] = useState<string | null>(null);
  const [loadingRemoteVideo, setLoadingRemoteVideo] = useState(false);
  const [renderingMp4, setRenderingMp4] = useState(false);
  const [aiBusyMsg, setAiBusyMsg] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);

  const clipStart = job?.clipStartSec ?? 0;
  const clipDuration =
    job?.clipEndSec && job.clipEndSec > clipStart
      ? job.clipEndSec - clipStart
      : undefined;

  const maxCueEnd = job
    ? Math.max(clipDuration ?? 25, ...job.cues.map((c) => c.endSec + 1))
    : 25;

  const activeVideoUrl = job?.localVideoUrl || remoteVideoUrl;

  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(job?.cues[0]?.startSec ?? 0);
    setExportNotice(null);
    setRemoteVideoUrl(null);
    setAiError(null);
  }, [job?.id]);

  useEffect(() => {
    if (!isPlaying || activeVideoUrl) return;
    const timer = window.setInterval(() => {
      setCurrentTime((prev) => {
        if (prev >= maxCueEnd) {
          setIsPlaying(false);
          return 0;
        }
        return Number((prev + 0.2).toFixed(1));
      });
    }, 200);
    return () => window.clearInterval(timer);
  }, [isPlaying, activeVideoUrl, maxCueEnd]);

  if (!job) {
    return (
      <div className="p-10 text-center bg-[#0D1224] border border-slate-800 rounded-xl text-sm text-slate-400">
        Chưa có tập phim nào để chỉnh sửa phụ đề.
      </div>
    );
  }

  const activeCue = job.cues.find(
    (c) => currentTime >= c.startSec && currentTime <= c.endSec
  );

  const togglePlay = () => {
    if (activeVideoUrl && videoRef.current) {
      if (videoRef.current.paused) {
        if (
          videoRef.current.currentTime < clipStart ||
          (job.clipEndSec && videoRef.current.currentTime >= job.clipEndSec)
        ) {
          videoRef.current.currentTime = clipStart;
        }
        void videoRef.current.play();
        setIsPlaying(true);
      } else {
        videoRef.current.pause();
        setIsPlaying(false);
      }
      return;
    }
    setIsPlaying((prev) => !prev);
  };

  const seekTo = (sec: number) => {
    const clamped = Math.max(0, sec);
    setCurrentTime(clamped);
    if (activeVideoUrl && videoRef.current) {
      videoRef.current.currentTime = clipStart + clamped;
    }
  };

  const handleLoadRemoteVideo = async () => {
    setAiError(null);
    setLoadingRemoteVideo(true);
    try {
      const signedUrl = await getProtectedDownloadUrl(job.id, 'input');
      setRemoteVideoUrl(signedUrl);
      setExportNotice('Đã tải luồng phát video gốc từ Backblaze B2.');
    } catch (err) {
      setAiError(
        err instanceof Error
          ? err.message
          : 'Không lấy được video gốc từ Backblaze B2.'
      );
    } finally {
      setLoadingRemoteVideo(false);
    }
  };

  const handleAiTranslateExistingCues = async () => {
    if (job.cues.length === 0) return;
    setAiError(null);
    setExportNotice(null);
    setAiBusyMsg(`AI Gemini đang dịch ${job.cues.length} câu thoại sang tiếng Việt...`);
    try {
      const res = await translateJobSubtitles({
        jobId: job.id,
        projectId: job.projectId,
        cues: job.cues.map((c) => ({
          startSec: c.startSec,
          endSec: c.endSec,
          chineseText: c.chineseText || c.vietnameseText,
        })),
        glossary: (project?.glossary ?? []).map((g) => ({
          chinese: g.chinese,
          vietnamese: g.vietnamese,
          category: g.category,
        })),
      });
      if (onApplyAiCues) {
        onApplyAiCues(job.id, res.cues);
      } else {
        onUpdateCues(job.id, res.cues);
      }
      setExportNotice(
        `AI Gemini đã dịch xong ${res.cues.length} câu phụ đề tiếng Việt và lưu vào Supabase!`
      );
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Lỗi khi dịch phụ đề bằng AI.');
    } finally {
      setAiBusyMsg(null);
    }
  };

  const handleAiTranscribeFromStorage = async () => {
    setAiError(null);
    setExportNotice(null);
    setAiBusyMsg('AI Groq Whisper đang tách lời thoại tiếng Trung từ video trên Backblaze B2...');
    try {
      const sttRes = await transcribeJobFromStorage(job.id);
      if (sttRes.segments.length === 0) {
        setExportNotice('AI không phát hiện lời thoại tiếng Trung rõ ràng trong video này.');
        return;
      }
      setAiBusyMsg(`AI Gemini đang dịch ${sttRes.segments.length} câu thoại sang tiếng Việt...`);
      const transRes = await translateJobSubtitles({
        jobId: job.id,
        projectId: job.projectId,
        cues: sttRes.segments,
        glossary: (project?.glossary ?? []).map((g) => ({
          chinese: g.chinese,
          vietnamese: g.vietnamese,
          category: g.category,
        })),
      });
      if (onApplyAiCues) {
        onApplyAiCues(job.id, transRes.cues);
      } else {
        onUpdateCues(job.id, transRes.cues);
      }
      setExportNotice(
        `Hoàn tất! Đã tách và dịch ${transRes.cues.length} câu Vietsub thật cho "${job.episodeTitle}".`
      );
    } catch (err) {
      setAiError(
        err instanceof Error
          ? err.message
          : 'Không tách được tiếng Trung từ video trên kho lưu trữ.'
      );
    } finally {
      setAiBusyMsg(null);
    }
  };

  const handleAiTranscribeLocalFile = async (file: File | undefined) => {
    if (!file) return;
    setAiError(null);
    setExportNotice(null);
    try {
      const clipRange =
        job.clipEndSec && job.clipEndSec > (job.clipStartSec ?? 0)
          ? { startSec: job.clipStartSec ?? 0, endSec: job.clipEndSec }
          : undefined;
      const chunks = await extractAudioChunksFromFile(
        file,
        (msg) => setAiBusyMsg(msg),
        clipRange
      );
      const allSegs: TranscribedSegment[] = [];
      let partialWarning: string | null = null;
      for (let i = 0; i < chunks.length; i += 1) {
        setAiBusyMsg(
          `AI Groq Whisper đang nghe lời thoại tiếng Trung (phần ${i + 1}/${chunks.length})...`
        );
        try {
          const sttRes = await transcribeAudioChunk(
            job.id,
            chunks[i].blob,
            chunks[i].fileName,
            chunks[i].offsetSec
          );
          allSegs.push(...sttRes.segments);
        } catch (chunkErr) {
          if (allSegs.length > 0) {
            partialWarning =
              chunkErr instanceof Error
                ? chunkErr.message
                : 'Đạt giới hạn miễn phí tạm thời của Groq.';
            break;
          }
          throw chunkErr;
        }
      }
      if (allSegs.length === 0) {
        setExportNotice('AI không phát hiện lời thoại tiếng Trung rõ ràng trong file này.');
        return;
      }
      setAiBusyMsg(`AI Gemini đang dịch ${allSegs.length} câu thoại sang tiếng Việt...`);
      const transRes = await translateJobSubtitles({
        jobId: job.id,
        projectId: job.projectId,
        cues: allSegs,
        glossary: (project?.glossary ?? []).map((g) => ({
          chinese: g.chinese,
          vietnamese: g.vietnamese,
          category: g.category,
        })),
      });
      if (onApplyAiCues) {
        onApplyAiCues(job.id, transRes.cues);
      } else {
        onUpdateCues(job.id, transRes.cues);
      }
      if (!activeVideoUrl) {
        setRemoteVideoUrl(URL.createObjectURL(file));
      }
      if (partialWarning) {
        setAiError(
          `Đã lưu được ${transRes.cues.length} câu Vietsub đầu tiên. Phần còn lại tạm dừng do giới hạn miễn phí của Groq: ${partialWarning}`
        );
      } else {
        setExportNotice(
          `Hoàn tất! Đã tách và dịch ${transRes.cues.length} câu Vietsub thật cho "${job.episodeTitle}".`
        );
      }
    } catch (err) {
      setAiError(
        err instanceof Error ? err.message : 'Lỗi khi tách âm thanh và dịch bằng AI.'
      );
    } finally {
      setAiBusyMsg(null);
    }
  };

  const handleCueChange = (
    cueId: string,
    patch: Partial<SubtitleCue>
  ) => {
    const next = job.cues.map((c) => (c.id === cueId ? { ...c, ...patch } : c));
    onUpdateCues(job.id, next);
  };

  const handleAddCue = () => {
    const lastEnd = job.cues.length
      ? job.cues[job.cues.length - 1].endSec
      : 0;
    const newCue: SubtitleCue = {
      id: `cue-${Date.now()}`,
      index: job.cues.length + 1,
      startSec: Number((lastEnd + 0.3).toFixed(1)),
      endSec: Number((lastEnd + 4.0).toFixed(1)),
      chineseText: '新台词...',
      vietnameseText: 'Lời thoại mới...',
      speaker: 'male',
      characterName: 'Nhân vật',
    };
    onUpdateCues(job.id, [...job.cues, newCue]);
  };

  const handleDeleteCue = (cueId: string) => {
    const next = job.cues
      .filter((c) => c.id !== cueId)
      .map((c, idx) => ({ ...c, index: idx + 1 }));
    onUpdateCues(job.id, next);
  };

  const handleDownloadSRT = () => {
    const srt = generateSRT(job.cues);
    const safeName = job.fileName.replace(/\.[^/.]+$/, '');
    downloadTextFile(`${safeName}_vietsub.srt`, srt);
    setExportNotice(`Đã tải xuống file ${safeName}_vietsub.srt thật từ trình duyệt.`);
  };

  const handleDownloadASS = () => {
    const ass = generateASS(job.cues, job.subtitleStyle, job.episodeTitle);
    const safeName = job.fileName.replace(/\.[^/.]+$/, '');
    downloadTextFile(`${safeName}_vietsub.ass`, ass);
    setExportNotice(`Đã tải xuống file ${safeName}_vietsub.ass giữ nguyên font và màu đã chọn.`);
  };

  const handleRenderMP4 = async () => {
    if (!isBackendConfigured) {
      setExportNotice(
        'DEMO: Cần cấu hình VITE_API_BASE_URL và GitHub Render Worker để xuất file MP4 thật.'
      );
      return;
    }

    setAiError(null);
    setExportNotice(null);
    setRenderingMp4(true);
    try {
      const res = await requestRenderJob(job.id);
      onJobStatusChanged?.(job.id, 'Rendering');
      setExportNotice(res.message);
    } catch (err) {
      setAiError(
        err instanceof Error ? err.message : 'Không thể gửi lệnh xuất MP4.'
      );
    } finally {
      setRenderingMp4(false);
    }
  };

  const handleDownloadOutputMP4 = async () => {
    setAiError(null);
    try {
      const url = await getProtectedDownloadUrl(job.id, 'output');
      const a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.download = `${job.fileName.replace(/\.[^/.]+$/, '')}_vietsub.mp4`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setExportNotice('Đang tải video MP4 thành phẩm từ Backblaze B2...');
    } catch (err) {
      setAiError(
        err instanceof Error ? err.message : 'Không lấy được link tải MP4.'
      );
    }
  };

  const effectiveAspect =
    job.exportAspect === 'original' ? job.sourceAspect : job.exportAspect;

  const positionClass =
    job.subtitleStyle.verticalPosition === 'top'
      ? 'top-5'
      : job.subtitleStyle.verticalPosition === 'lower-middle'
      ? 'bottom-16'
      : 'bottom-6';

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-50">
            Trình chỉnh sửa phụ đề Vietsub
          </h1>
          <p className="text-sm text-slate-400 mt-0.5">
            {project?.title} · {job.episodeTitle}
            {job.totalParts && job.totalParts > 1 && (
              <span className="ml-2 inline-flex items-center px-2 py-0.5 rounded bg-blue-600/20 border border-blue-500/40 text-xs font-mono text-blue-300">
                Phần {job.partIndex}/{job.totalParts} ({formatDuration(clipStart)} –{' '}
                {formatDuration(job.clipEndSec ?? clipStart + job.durationSec)})
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={job.id}
            onChange={(e) => onSelectJob(e.target.value)}
            className="px-3 py-2 text-xs bg-[#0D1224] border border-slate-800 rounded-lg text-slate-100 max-w-xs"
          >
            {jobs.map((item) => (
              <option key={item.id} value={item.id}>
                {item.episodeTitle} ({item.cues.length > 0 ? `${item.cues.length} câu` : 'Chưa dịch'})
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={handleDownloadSRT}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Tải .SRT</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadASS}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Tải .ASS</span>
          </button>

          {job.outputStorageKey && (
            <button
              type="button"
              onClick={handleDownloadOutputMP4}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg transition-colors whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Tải MP4 thành phẩm</span>
            </button>
          )}

          <button
            type="button"
            disabled={renderingMp4}
            onClick={handleRenderMP4}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
          >
            <Film className="h-3.5 w-3.5" />
            <span>
              {renderingMp4
                ? 'Đang gửi lệnh xuất MP4...'
                : isBackendConfigured
                ? job.outputStorageKey
                  ? 'Xuất lại MP4 (Cloud)'
                  : 'Xuất MP4 + Thuyết minh'
                : 'Xuất MP4 gắn sub (Demo)'}
            </span>
          </button>
        </div>
      </div>

      {exportNotice && (
        <div className="p-3.5 rounded-xl bg-blue-950/40 border border-blue-700/50 text-xs text-blue-200">
          {exportNotice}
        </div>
      )}

      {aiError && (
        <div className="p-3.5 rounded-xl bg-rose-950/40 border border-rose-700/50 text-xs text-rose-200">
          {aiError}
        </div>
      )}

      {aiBusyMsg && (
        <div className="p-3.5 rounded-xl bg-violet-950/40 border border-violet-700/50 text-xs text-violet-200">
          {aiBusyMsg}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-5 bg-[#0D1224] border border-slate-800/80 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-300">
              Xem trước khung hình ({effectiveAspect})
            </span>

            <div className="flex items-center gap-1 p-1 bg-[#070913] border border-slate-800 rounded-lg">
              {(['original', '9:16', '16:9'] as const).map((ratio) => (
                <button
                  key={ratio}
                  type="button"
                  onClick={() =>
                    onUpdateExportSettings(job.id, ratio, job.verticalFillMode)
                  }
                  className={`px-2.5 py-1 text-xs rounded transition-colors ${
                    job.exportAspect === ratio
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {ratio === 'original' ? 'Gốc' : ratio}
                </button>
              ))}
            </div>
          </div>

          <div className="flex justify-center bg-[#070913] border border-slate-800/80 rounded-xl p-4">
            <div
              className={`relative overflow-hidden rounded-lg bg-black border border-slate-800 flex items-center justify-center ${
                effectiveAspect === '9:16'
                  ? 'w-[260px] h-[462px]'
                  : 'w-full aspect-video'
              }`}
            >
              {effectiveAspect === '9:16' && job.verticalFillMode === 'blur' && (
                <img
                  src={job.previewImageUrl}
                  alt=""
                  aria-hidden="true"
                  referrerPolicy="no-referrer"
                  className="absolute inset-0 w-full h-full object-cover blur-xl scale-110 opacity-45"
                />
              )}

              {activeVideoUrl ? (
                <video
                  ref={videoRef}
                  src={activeVideoUrl}
                  onLoadedMetadata={() => {
                    if (videoRef.current && clipStart > 0) {
                      videoRef.current.currentTime = clipStart;
                    }
                  }}
                  onTimeUpdate={() => {
                    if (videoRef.current) {
                      const raw = videoRef.current.currentTime;
                      if (job.clipEndSec && raw >= job.clipEndSec) {
                        videoRef.current.pause();
                        setIsPlaying(false);
                        setCurrentTime(Number((job.clipEndSec - clipStart).toFixed(1)));
                        return;
                      }
                      setCurrentTime(Number(Math.max(0, raw - clipStart).toFixed(1)));
                    }
                  }}
                  onEnded={() => setIsPlaying(false)}
                  className={`relative z-10 max-h-full max-w-full ${
                    job.verticalFillMode === 'crop' ? 'w-full h-full object-cover' : 'object-contain'
                  }`}
                />
              ) : (
                <img
                  src={job.previewImageUrl}
                  alt={job.episodeTitle}
                  referrerPolicy="no-referrer"
                  className={`relative z-10 w-full h-full ${
                    effectiveAspect === '9:16' && job.verticalFillMode === 'blur' && job.sourceAspect === '16:9'
                      ? 'object-contain'
                      : 'object-cover'
                  }`}
                />
              )}

              <div className="absolute inset-0 z-10 bg-gradient-to-t from-black/70 via-transparent to-black/20 pointer-events-none" />

              {activeCue && (
                <div
                  className={`absolute inset-x-3 z-20 flex justify-center pointer-events-none ${positionClass}`}
                >
                  <div
                    className="px-3 py-1.5 rounded text-center leading-snug max-w-[92%]"
                    style={{
                      fontFamily: job.subtitleStyle.fontFamily,
                      fontSize: `${Math.max(12, Math.round(job.subtitleStyle.fontSizePx * 0.78))}px`,
                      color: job.subtitleStyle.primaryColor,
                      fontWeight: job.subtitleStyle.bold ? 700 : 500,
                      backgroundColor: `rgba(2, 6, 23, ${job.subtitleStyle.backgroundOpacity})`,
                      textShadow: `0 1px 3px ${job.subtitleStyle.outlineColor}, 0 0 2px ${job.subtitleStyle.outlineColor}`,
                    }}
                  >
                    {activeCue.vietnameseText}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={togglePlay}
                className="p-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors"
                aria-label={isPlaying ? 'Tạm dừng' : 'Phát'}
              >
                {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              </button>

              <input
                type="range"
                min={0}
                max={
                  clipDuration ??
                  (activeVideoUrl && videoRef.current?.duration
                    ? videoRef.current.duration
                    : maxCueEnd)
                }
                step={0.1}
                value={currentTime}
                onChange={(e) => seekTo(Number(e.target.value))}
                className="flex-1 accent-blue-500"
              />

              <span className="font-mono text-xs text-slate-300 whitespace-nowrap">
                {formatDuration(currentTime)}
              </span>

              <button
                type="button"
                onClick={() => seekTo(0)}
                title="Phát lại từ đầu"
                className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            </div>
            {!activeVideoUrl && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <p className="text-xs text-slate-500">
                  Đang xem trước trên ảnh tĩnh.
                </p>
                {isBackendConfigured && job.sourceType !== 'douyin_url' && (
                  <button
                    type="button"
                    disabled={loadingRemoteVideo}
                    onClick={handleLoadRemoteVideo}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-200 bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/40 rounded-lg transition-colors"
                  >
                    <Video className="h-3.5 w-3.5" />
                    <span>
                      {loadingRemoteVideo
                        ? 'Đang lấy link video...'
                        : 'Phát video gốc từ Backblaze B2'}
                    </span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="xl:col-span-7 bg-[#0D1224] border border-slate-800/80 rounded-xl overflow-hidden">
          <div className="flex items-center justify-between px-5 py-3 border-b border-slate-800/80">
            <div className="flex items-center gap-1 p-1 bg-[#070913] border border-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => setRightTab('cues')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  rightTab === 'cues'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Lời thoại & Timestamp ({job.cues.length})
              </button>
              <button
                type="button"
                onClick={() => setRightTab('style')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  rightTab === 'style'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Mẫu & Giao diện phụ đề
              </button>
            </div>

            {rightTab === 'cues' && (
              <div className="flex flex-wrap items-center gap-2">
                {isBackendConfigured && (
                  <>
                    <input
                      ref={localAudioInputRef}
                      type="file"
                      accept="video/mp4,video/quicktime,video/x-matroska,.mp4,.mov,.mkv"
                      className="hidden"
                      onChange={(e) =>
                        handleAiTranscribeLocalFile(e.target.files?.[0])
                      }
                    />
                    {job.cues.length > 0 ? (
                      <button
                        type="button"
                        disabled={Boolean(aiBusyMsg)}
                        onClick={handleAiTranslateExistingCues}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-violet-200 bg-violet-600/20 hover:bg-violet-600/30 border border-violet-500/40 rounded-lg disabled:opacity-60"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        <span>Dịch lại bằng AI</span>
                      </button>
                    ) : (
                      <>
                        {job.fileSizeBytes > 0 && job.fileSizeBytes <= 24 * 1024 * 1024 && (
                          <button
                            type="button"
                            disabled={Boolean(aiBusyMsg)}
                            onClick={handleAiTranscribeFromStorage}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-violet-200 bg-violet-600/20 hover:bg-violet-600/30 border border-violet-500/40 rounded-lg disabled:opacity-60"
                          >
                            <Sparkles className="h-3.5 w-3.5" />
                            <span>AI tách & dịch từ B2</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={Boolean(aiBusyMsg)}
                          onClick={() => localAudioInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-200 bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 rounded-lg disabled:opacity-60"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          <span>Chọn video để AI tách & dịch</span>
                        </button>
                      </>
                    )}
                  </>
                )}

                <button
                  type="button"
                  onClick={handleAddCue}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-300 bg-blue-600/15 hover:bg-blue-600/25 border border-blue-500/30 rounded-lg"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Thêm câu</span>
                </button>
              </div>
            )}
          </div>

          {rightTab === 'cues' ? (
            <div className="divide-y divide-slate-800/70 max-h-[580px] overflow-y-auto">
              {job.cues.length === 0 && (
                <div className="p-8 text-center text-xs text-slate-400 space-y-4">
                  <div className="space-y-1.5">
                    <p className="text-sm font-medium text-slate-200">
                      Tập phim này ({job.episodeTitle}) chưa có lời thoại được dịch.
                    </p>
                    <p className="text-slate-400 max-w-lg mx-auto leading-relaxed">
                      {job.sourceType === 'douyin_url'
                        ? 'Video từ link Douyin chưa được máy chủ tải về tách chữ. Hãy bấm nút dưới đây để Cloud Worker tự tải và dịch, hoặc chọn file MP4 từ máy để dịch ngay.'
                        : 'Hãy chọn file video từ máy (tự cắt tối đa 3 phút/phần) để AI nhận diện tiếng Trung và hiện chữ tiếng Việt ngay tại đây để bạn sửa.'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-center gap-2.5">
                    {isBackendConfigured && (
                      <>
                        <button
                          type="button"
                          disabled={Boolean(aiBusyMsg)}
                          onClick={() => localAudioInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg disabled:opacity-60"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          <span>Chọn video để AI tách & dịch ngay</span>
                        </button>

                        {job.sourceType === 'douyin_url' ? (
                          <button
                            type="button"
                            disabled={renderingMp4}
                            onClick={handleRenderMP4}
                            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-violet-100 bg-violet-600 hover:bg-violet-500 rounded-lg disabled:opacity-60"
                          >
                            <Film className="h-3.5 w-3.5" />
                            <span>Tải Douyin & Dịch trên Cloud Worker</span>
                          </button>
                        ) : (
                          job.fileSizeBytes > 0 &&
                          job.fileSizeBytes <= 24 * 1024 * 1024 && (
                            <button
                              type="button"
                              disabled={Boolean(aiBusyMsg)}
                              onClick={handleAiTranscribeFromStorage}
                              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-violet-200 bg-violet-600/25 hover:bg-violet-600/40 border border-violet-500/40 rounded-lg disabled:opacity-60"
                            >
                              <Sparkles className="h-3.5 w-3.5" />
                              <span>AI tách & dịch từ B2</span>
                            </button>
                          )
                        )}
                      </>
                    )}

                    <button
                      type="button"
                      onClick={handleAddCue}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-blue-200 bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/40 rounded-lg"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Thêm câu thủ công</span>
                    </button>
                  </div>
                </div>
              )}
              {job.cues.map((cue, idx) => {
                const isCurrent = activeCue?.id === cue.id;
                return (
                  <div
                    key={cue.id}
                    className={`p-4 space-y-3 transition-colors ${
                      isCurrent ? 'bg-blue-950/25' : 'hover:bg-slate-800/20'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => seekTo(cue.startSec)}
                        className="font-mono text-xs text-blue-400 hover:underline"
                      >
                        Câu #{idx + 1} · Nhảy tới {cue.startSec.toFixed(1)}s
                      </button>

                      <div className="flex items-center gap-2">
                        <label className="text-xs text-slate-400">
                          Bắt đầu (s)
                          <input
                            type="number"
                            step={0.1}
                            min={0}
                            value={cue.startSec}
                            onChange={(e) =>
                              handleCueChange(cue.id, {
                                startSec: Math.max(0, Number(e.target.value)),
                              })
                            }
                            className="ml-1.5 w-16 px-2 py-1 text-xs font-mono bg-[#070913] border border-slate-800 rounded text-slate-100"
                          />
                        </label>
                        <label className="text-xs text-slate-400">
                          Kết thúc (s)
                          <input
                            type="number"
                            step={0.1}
                            min={0}
                            value={cue.endSec}
                            onChange={(e) =>
                              handleCueChange(cue.id, {
                                endSec: Math.max(cue.startSec + 0.2, Number(e.target.value)),
                              })
                            }
                            className="ml-1.5 w-16 px-2 py-1 text-xs font-mono bg-[#070913] border border-slate-800 rounded text-slate-100"
                          />
                        </label>
                        <button
                          type="button"
                          onClick={() => handleDeleteCue(cue.id)}
                          aria-label="Xóa dòng phụ đề"
                          className="p-1.5 text-slate-500 hover:text-rose-400 rounded"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div>
                        <div className="text-[11px] text-slate-500 mb-1">Tiếng Trung gốc</div>
                        <input
                          type="text"
                          value={cue.chineseText}
                          onChange={(e) =>
                            handleCueChange(cue.id, { chineseText: e.target.value })
                          }
                          placeholder="Lời thoại tiếng Trung..."
                          className="w-full px-3 py-1.5 text-xs bg-[#070913]/80 border border-slate-800 rounded-lg text-slate-300 focus:outline-none focus:border-blue-500"
                        />
                      </div>
                      <div>
                        <div className="text-[11px] text-blue-400/90 mb-1">
                          Lời thoại tiếng Việt (Sửa trực tiếp — tự động lưu)
                        </div>
                        <textarea
                          rows={2}
                          value={cue.vietnameseText}
                          onChange={(e) =>
                            handleCueChange(cue.id, { vietnameseText: e.target.value })
                          }
                          placeholder="Bản dịch tiếng Việt..."
                          className="w-full px-3 py-2 text-sm bg-[#070913] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="p-5 space-y-6">
              <div className="space-y-2.5">
                <div className="text-xs font-semibold text-slate-200">
                  Chọn mẫu phụ đề thiết kế sẵn (4 phong cách)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {SUBTITLE_PRESETS.map((preset) => {
                    const active = job.subtitleStyle.presetId === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => onUpdateStyle(job.id, preset.style)}
                        className={`text-left p-3.5 rounded-xl border transition-colors ${
                          active
                            ? 'bg-blue-600/15 border-blue-500 text-slate-100'
                            : 'bg-[#070913] border-slate-800 text-slate-300 hover:border-slate-700'
                        }`}
                      >
                        <div className="text-xs font-semibold">{preset.name}</div>
                        <div className="text-xs text-slate-400 mt-1 leading-relaxed">
                          {preset.description}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-800/80">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Font chữ
                  </label>
                  <select
                    value={job.subtitleStyle.fontFamily}
                    onChange={(e) =>
                      onUpdateStyle(job.id, {
                        ...job.subtitleStyle,
                        fontFamily: e.target.value,
                      })
                    }
                    className="w-full px-3 py-2 text-xs bg-[#070913] border border-slate-800 rounded-lg text-slate-100"
                  >
                    <option value="Plus Jakarta Sans">Plus Jakarta Sans (Hiện đại)</option>
                    <option value="Outfit">Outfit (Đậm, rõ trên TikTok)</option>
                    <option value="Georgia">Georgia (Cổ trang / Thư pháp)</option>
                    <option value="Arial">Arial (Phổ thông)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Vị trí hiển thị
                  </label>
                  <select
                    value={job.subtitleStyle.verticalPosition}
                    onChange={(e) =>
                      onUpdateStyle(job.id, {
                        ...job.subtitleStyle,
                        verticalPosition: e.target.value as SubtitleStyleConfig['verticalPosition'],
                      })
                    }
                    className="w-full px-3 py-2 text-xs bg-[#070913] border border-slate-800 rounded-lg text-slate-100"
                  >
                    <option value="bottom">Sát cạnh dưới (16:9 chuẩn)</option>
                    <option value="lower-middle">Trên thanh mô tả TikTok (9:16)</option>
                    <option value="top">Phía trên khung hình</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Kích thước chữ ({job.subtitleStyle.fontSizePx}px)
                  </label>
                  <input
                    type="range"
                    min={14}
                    max={30}
                    value={job.subtitleStyle.fontSizePx}
                    onChange={(e) =>
                      onUpdateStyle(job.id, {
                        ...job.subtitleStyle,
                        fontSizePx: Number(e.target.value),
                      })
                    }
                    className="w-full accent-blue-500"
                  />
                </div>

                <div className="flex items-center gap-4">
                  <label className="flex-1 text-xs font-medium text-slate-300">
                    Màu chữ
                    <input
                      type="color"
                      value={job.subtitleStyle.primaryColor}
                      onChange={(e) =>
                        onUpdateStyle(job.id, {
                          ...job.subtitleStyle,
                          primaryColor: e.target.value,
                        })
                      }
                      className="mt-1.5 block h-9 w-full rounded bg-[#070913] border border-slate-800 cursor-pointer"
                    />
                  </label>
                  <label className="flex-1 text-xs font-medium text-slate-300">
                    Màu viền
                    <input
                      type="color"
                      value={job.subtitleStyle.outlineColor}
                      onChange={(e) =>
                        onUpdateStyle(job.id, {
                          ...job.subtitleStyle,
                          outlineColor: e.target.value,
                        })
                      }
                      className="mt-1.5 block h-9 w-full rounded bg-[#070913] border border-slate-800 cursor-pointer"
                    />
                  </label>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
