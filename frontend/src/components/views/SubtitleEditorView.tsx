import React, { useEffect, useRef, useState } from 'react';
import {
  Download,
  Film,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import {
  formatDuration,
  generateASS,
  generateSRT,
  downloadTextFile,
  SUBTITLE_PRESETS,
} from '../../data/demoData';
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
  onUpdateStyle,
  onUpdateExportSettings,
}) => {
  const job = jobs.find((j) => j.id === selectedJobId) ?? jobs[0];
  const project = projects.find((p) => p.id === job?.projectId);

  const videoRef = useRef<HTMLVideoElement>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(1.2);
  const [rightTab, setRightTab] = useState<'cues' | 'style'>('cues');
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const maxCueEnd = job
    ? Math.max(25, ...job.cues.map((c) => c.endSec + 1))
    : 25;

  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(job?.cues[0]?.startSec ?? 0);
    setExportNotice(null);
  }, [job?.id]);

  useEffect(() => {
    if (!isPlaying || job?.localVideoUrl) return;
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
  }, [isPlaying, job?.localVideoUrl, maxCueEnd]);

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
    if (job.localVideoUrl && videoRef.current) {
      if (videoRef.current.paused) {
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
    setCurrentTime(sec);
    if (job.localVideoUrl && videoRef.current) {
      videoRef.current.currentTime = sec;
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

  const handleDemoRenderMP4 = () => {
    setExportNotice(
      'DEMO: Trên bản hoàn chỉnh ở Giai đoạn 9, lệnh này sẽ đẩy cấu hình phụ đề ASS vào hàng đợi FFmpeg Worker để gắn cứng phụ đề vào video MP4.'
    );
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
                {item.episodeTitle} ({item.sourceAspect})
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

          <button
            type="button"
            onClick={handleDemoRenderMP4}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors whitespace-nowrap"
          >
            <Film className="h-3.5 w-3.5" />
            <span>Xuất MP4 gắn sub (Demo)</span>
          </button>
        </div>
      </div>

      {exportNotice && (
        <div className="p-3.5 rounded-xl bg-blue-950/40 border border-blue-700/50 text-xs text-blue-200">
          {exportNotice}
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

              {job.localVideoUrl ? (
                <video
                  ref={videoRef}
                  src={job.localVideoUrl}
                  onTimeUpdate={() => {
                    if (videoRef.current) {
                      setCurrentTime(Number(videoRef.current.currentTime.toFixed(1)));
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
                max={job.localVideoUrl && videoRef.current?.duration ? videoRef.current.duration : maxCueEnd}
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
            {!job.localVideoUrl && (
              <p className="text-xs text-slate-500">
                Đang xem trước trên ảnh tĩnh Demo. Để phát video thật, hãy tải video từ máy tính tại mục &ldquo;Dịch video mới&rdquo;.
              </p>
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
              <button
                type="button"
                onClick={handleAddCue}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-300 bg-blue-600/15 hover:bg-blue-600/25 border border-blue-500/30 rounded-lg"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Thêm câu</span>
              </button>
            )}
          </div>

          {rightTab === 'cues' ? (
            <div className="divide-y divide-slate-800/70 max-h-[580px] overflow-y-auto">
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
                      <input
                        type="text"
                        value={cue.chineseText}
                        onChange={(e) =>
                          handleCueChange(cue.id, { chineseText: e.target.value })
                        }
                        placeholder="Lời thoại tiếng Trung..."
                        className="w-full px-3 py-1.5 text-xs bg-[#070913]/80 border border-slate-800 rounded-lg text-slate-400 focus:outline-none focus:border-blue-500"
                      />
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
