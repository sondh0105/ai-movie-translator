import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  Film,
  Link2,
  RefreshCw,
  Search,
  Subtitles,
} from 'lucide-react';
import {
  downloadTextFile,
  formatBytes,
  formatDuration,
  generateSRT,
  JOB_STATUS_LABELS,
} from '../../data/demoData';
import {
  getProtectedDownloadUrl,
  isBackendConfigured,
  requestRenderJob,
} from '../../services/backendApi';
import { DemoUser, EpisodeJob, JobStatus, Project } from '../../types/translator';

interface HistoryViewProps {
  currentUser: DemoUser;
  jobs: EpisodeJob[];
  projects: Project[];
  onOpenSubtitleEditor: (jobId: string) => void;
  onRetryJob: (jobId: string) => void;
  onRefreshJobs?: () => void;
  onJobStatusChanged?: (jobId: string, status: EpisodeJob['status']) => void;
}

export const HistoryView: React.FC<HistoryViewProps> = ({
  currentUser,
  jobs,
  projects,
  onOpenSubtitleEditor,
  onRetryJob,
  onRefreshJobs,
  onJobStatusChanged,
}) => {
  const [statusFilter, setStatusFilter] = useState<'all' | 'Completed' | 'Running' | 'Failed'>('all');
  const [query, setQuery] = useState('');
  const [downloadNote, setDownloadNote] = useState<string | null>(null);
  const [busyJobId, setBusyJobId] = useState<string | null>(null);

  const visibleJobs =
    currentUser.role === 'admin'
      ? jobs
      : jobs.filter((j) => j.ownerId === currentUser.id);

  const filtered = visibleJobs.filter((job) => {
    const projectTitle =
      projects.find((p) => p.id === job.projectId)?.title ?? '';
    const matchesSearch =
      job.episodeTitle.toLowerCase().includes(query.toLowerCase()) ||
      projectTitle.toLowerCase().includes(query.toLowerCase());
    if (!matchesSearch) return false;
    if (statusFilter === 'all') return true;
    if (statusFilter === 'Completed') return job.status === 'Completed';
    if (statusFilter === 'Failed') return job.status === 'Failed';
    return job.status !== 'Completed' && job.status !== 'Failed';
  });

  const isRunning = (status: JobStatus) =>
    status !== 'Completed' && status !== 'Failed';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-50">
            Lịch sử xử lý video
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Theo dõi toàn bộ hàng đợi xử lý, tải lại phụ đề hoặc video MP4 hoàn chỉnh.
          </p>
        </div>

        {onRefreshJobs && (
          <button
            type="button"
            onClick={onRefreshJobs}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#0D1224] hover:bg-slate-800 border border-slate-800 rounded-lg transition-colors w-fit"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Làm mới trạng thái</span>
          </button>
        )}
      </div>

      {downloadNote && (
        <div className="p-3.5 rounded-xl bg-blue-950/35 border border-blue-700/50 text-xs text-blue-200">
          {downloadNote}
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-[#0D1224] border border-slate-800 rounded-lg w-fit">
          {(
            [
              { id: 'all', label: 'Tất cả' },
              { id: 'Running', label: 'Đang chạy' },
              { id: 'Completed', label: 'Hoàn thành' },
              { id: 'Failed', label: 'Lỗi' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                statusFilter === tab.id
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="h-4 w-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm theo tên tập hoặc bộ phim..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-[#0D1224] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
          />
        </div>
      </div>

      <div className="bg-[#0D1224] border border-slate-800/80 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800/80 text-xs text-slate-400">
                <th className="py-3.5 px-5 font-medium">Tập phim</th>
                <th className="py-3.5 px-4 font-medium">Thông số</th>
                <th className="py-3.5 px-4 font-medium">Chế độ</th>
                <th className="py-3.5 px-4 font-medium">Trạng thái</th>
                <th className="py-3.5 px-5 font-medium text-right">Hành động</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-sm">
              {filtered.map((job) => {
                const project = projects.find((p) => p.id === job.projectId);
                return (
                  <tr key={job.id} className="hover:bg-slate-800/25">
                    <td className="py-4 px-5">
                      <div className="font-medium text-slate-100">
                        {job.episodeTitle}
                      </div>
                      <div className="text-xs text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span>
                          {project?.title} · Cập nhật {job.updatedAt}
                        </span>
                        {job.sourceType === 'douyin_url' && job.sourceUrl && (
                          <span className="inline-flex items-center gap-1 text-blue-300">
                            <Link2 className="h-3 w-3" />
                            <span className="truncate max-w-[220px]">{job.sourceUrl}</span>
                          </span>
                        )}
                      </div>
                      {job.errorMessage && (
                        <div className="text-xs text-rose-300 mt-1">
                          {job.errorMessage}
                        </div>
                      )}
                    </td>
                    <td className="py-4 px-4 font-mono text-xs text-slate-300 whitespace-nowrap">
                      {job.sourceType === 'douyin_url' ? 'Douyin' : job.fileFormat} ·{' '}
                      {formatDuration(job.durationSec)}
                      {job.fileSizeBytes > 0 ? ` · ${formatBytes(job.fileSizeBytes)}` : ''}
                    </td>
                    <td className="py-4 px-4 text-xs text-slate-300 whitespace-nowrap">
                      {job.outputMode === 'both'
                        ? 'Vietsub + Thuyết minh'
                        : job.outputMode === 'vietsub'
                        ? 'Vietsub'
                        : 'Thuyết minh'}
                    </td>
                    <td className="py-4 px-4 whitespace-nowrap">
                      <div className="flex items-center gap-2 text-xs">
                        {job.status === 'Completed' && (
                          <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                        )}
                        {job.status === 'Failed' && (
                          <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" />
                        )}
                        {isRunning(job.status) && (
                          <Clock className="h-4 w-4 text-violet-400 shrink-0" />
                        )}
                        <span
                          className={
                            job.status === 'Completed'
                              ? 'text-emerald-300'
                              : job.status === 'Failed'
                              ? 'text-rose-300'
                              : 'text-violet-300'
                          }
                        >
                          {JOB_STATUS_LABELS[job.status]}
                        </span>
                      </div>
                    </td>
                    <td className="py-4 px-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenSubtitleEditor(job.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-slate-200 bg-slate-800 hover:bg-slate-700 rounded-md"
                        >
                          <Subtitles className="h-3.5 w-3.5" />
                          <span>Sửa sub</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const srt = generateSRT(job.cues);
                            downloadTextFile(`${job.fileName}_vietsub.srt`, srt);
                            setDownloadNote(`Đã tải xuống file phụ đề ${job.fileName}_vietsub.srt.`);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-slate-200 bg-slate-800 hover:bg-slate-700 rounded-md"
                        >
                          <Download className="h-3.5 w-3.5" />
                          <span>SRT</span>
                        </button>
                        {job.outputStorageKey ? (
                          <button
                            type="button"
                            disabled={busyJobId === job.id}
                            onClick={async () => {
                              setBusyJobId(job.id);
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
                                setDownloadNote(
                                  `Đang tải video MP4 hoàn chỉnh cho "${job.episodeTitle}" từ Backblaze B2...`
                                );
                              } catch (err) {
                                setDownloadNote(
                                  err instanceof Error
                                    ? err.message
                                    : 'Không lấy được link tải MP4.'
                                );
                              } finally {
                                setBusyJobId(null);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 rounded-md"
                          >
                            <Download className="h-3.5 w-3.5" />
                            <span>Tải MP4</span>
                          </button>
                        ) : isBackendConfigured ? (
                          <button
                            type="button"
                            disabled={busyJobId === job.id || job.status === 'Rendering'}
                            onClick={async () => {
                              setBusyJobId(job.id);
                              try {
                                const res = await requestRenderJob(job.id);
                                onJobStatusChanged?.(job.id, 'Rendering');
                                setDownloadNote(res.message);
                              } catch (err) {
                                setDownloadNote(
                                  err instanceof Error
                                    ? err.message
                                    : 'Không gửi được lệnh xuất MP4.'
                                );
                              } finally {
                                setBusyJobId(null);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-60 rounded-md"
                          >
                            <Film className="h-3.5 w-3.5" />
                            <span>
                              {job.status === 'Rendering' ? 'Đang xuất...' : 'Xuất MP4'}
                            </span>
                          </button>
                        ) : (
                          job.status === 'Completed' && (
                            <button
                              type="button"
                              onClick={() =>
                                setDownloadNote(
                                  `DEMO: Video MP4 hoàn chỉnh cho "${job.episodeTitle}" sẽ tải từ Backblaze B2 khi gắn Backend.`
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-md"
                            >
                              <Download className="h-3.5 w-3.5" />
                              <span>MP4</span>
                            </button>
                          )
                        )}
                        {job.status === 'Failed' && (
                          <button
                            type="button"
                            onClick={() => onRetryJob(job.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-amber-200 bg-amber-600/20 hover:bg-amber-600/30 border border-amber-500/40 rounded-md"
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                            <span>Chạy lại</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
