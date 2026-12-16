import React from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Film,
  HardDrive,
  Loader2,
  Plus,
} from 'lucide-react';
import { formatBytes, formatDuration, JOB_STATUS_LABELS } from '../../data/demoData';
import { DemoUser, EpisodeJob, NavPage, Project } from '../../types/translator';

interface DashboardViewProps {
  currentUser: DemoUser;
  projects: Project[];
  jobs: EpisodeJob[];
  onNavigate: (page: NavPage) => void;
  onOpenProject: (projectId: string) => void;
  onOpenSubtitleEditor: (jobId: string) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  currentUser,
  projects,
  jobs,
  onNavigate,
  onOpenProject,
  onOpenSubtitleEditor,
}) => {
  const userJobs =
    currentUser.role === 'admin'
      ? jobs
      : jobs.filter((j) => j.ownerId === currentUser.id);

  const completedJobs = userJobs.filter((j) => j.status === 'Completed');
  const activeJobs = userJobs.filter(
    (j) => j.status !== 'Completed' && j.status !== 'Failed'
  );
  const totalDurationSec = userJobs.reduce((acc, j) => acc + j.durationSec, 0);
  const totalStorageBytes = userJobs.reduce((acc, j) => acc + j.fileSizeBytes, 0);

  const stats = [
    {
      label: 'Tổng số video đã xử lý',
      value: String(userJobs.length),
      sub: `${projects.length} dự án phim`,
      icon: Film,
    },
    {
      label: 'Tổng thời lượng video',
      value: formatDuration(totalDurationSec),
      sub: 'Giờ : Phút : Giây',
      icon: Clock,
    },
    {
      label: 'Số tác vụ đang chạy',
      value: String(activeJobs.length),
      sub: 'Hàng đợi xử lý',
      icon: Loader2,
    },
    {
      label: 'Số tác vụ hoàn thành',
      value: String(completedJobs.length),
      sub: 'Sẵn sàng tải MP4',
      icon: CheckCircle2,
    },
    {
      label: 'Dung lượng lưu trữ đã dùng',
      value: formatBytes(totalStorageBytes),
      sub: `Hạn mức ${formatBytes(currentUser.storageLimitBytes)}`,
      icon: HardDrive,
    },
  ];

  const getProjectTitle = (projectId: string) =>
    projects.find((p) => p.id === projectId)?.title ?? 'Dự án không xác định';

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-50">
            Tổng quan nền tảng dịch phim
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Theo dõi tiến độ nhận diện tiếng Trung, dịch Vietsub và xuất thuyết minh tiếng Việt.
          </p>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('translate-new')}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" />
          <span>Dịch video mới</span>
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
        {stats.map((stat) => {
          const Icon = stat.icon;
          return (
            <div
              key={stat.label}
              className="p-5 bg-[#0D1224] border border-slate-800/80 rounded-xl flex flex-col justify-between gap-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-400">
                  {stat.label}
                </span>
                <Icon className="h-4 w-4 text-blue-400 shrink-0" />
              </div>
              <div>
                <div className="font-mono text-2xl font-semibold text-slate-50 tabular-nums">
                  {stat.value}
                </div>
                <div className="text-xs text-slate-500 mt-1">{stat.sub}</div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-[#0D1224] border border-slate-800/80 rounded-xl overflow-hidden">
          <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800/80">
            <h2 className="font-display text-base font-semibold text-slate-100">
              Tác vụ xử lý gần đây
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('history')}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-400 hover:text-blue-300"
            >
              <span>Xem tất cả</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800/70 text-xs text-slate-400">
                  <th className="py-3 px-5 font-medium">Phim & Tập</th>
                  <th className="py-3 px-4 font-medium">Khung hình</th>
                  <th className="py-3 px-4 font-medium">Trạng thái</th>
                  <th className="py-3 px-5 font-medium text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 text-sm">
                {userJobs.slice(0, 6).map((job) => (
                  <tr
                    key={job.id}
                    className="hover:bg-slate-800/30 transition-colors"
                  >
                    <td className="py-3.5 px-5">
                      <div className="font-medium text-slate-100">
                        {job.episodeTitle}
                      </div>
                      <div className="text-xs text-slate-400 mt-0.5">
                        {getProjectTitle(job.projectId)} · {formatDuration(job.durationSec)} ·{' '}
                        {formatBytes(job.fileSizeBytes)}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs text-slate-300 whitespace-nowrap">
                      {job.sourceAspect} → {job.exportAspect === 'original' ? job.sourceAspect : job.exportAspect}
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <div className="flex items-center gap-2 text-xs">
                        {job.status === 'Completed' && (
                          <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                        )}
                        {job.status === 'Failed' && (
                          <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" />
                        )}
                        {job.status !== 'Completed' && job.status !== 'Failed' && (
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
                    <td className="py-3.5 px-5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onOpenSubtitleEditor(job.id)}
                        className="px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 rounded-md transition-colors"
                      >
                        Mở trình sửa
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-[#0D1224] border border-slate-800/80 rounded-xl overflow-hidden flex flex-col">
          <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800/80">
            <h2 className="font-display text-base font-semibold text-slate-100">
              Dự án phim gần đây
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('projects')}
              className="text-xs font-medium text-blue-400 hover:text-blue-300"
            >
              Quản lý dự án
            </button>
          </div>

          <div className="p-4 space-y-3 flex-1">
            {projects.slice(0, 3).map((project) => (
              <button
                key={project.id}
                type="button"
                onClick={() => onOpenProject(project.id)}
                className="w-full flex items-center gap-3.5 p-2.5 text-left rounded-lg hover:bg-slate-800/40 border border-transparent hover:border-slate-700/70 transition-colors"
              >
                <div className="h-14 w-12 shrink-0 rounded-md overflow-hidden bg-slate-900 border border-slate-800">
                  <img
                    src={project.coverImageUrl}
                    alt={project.title}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-slate-100 truncate">
                    {project.title}
                  </div>
                  <div className="text-xs text-slate-400 mt-0.5 truncate">
                    {project.format} · {project.glossary.length} từ điển tên riêng
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
