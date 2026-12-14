import React from 'react';
import { HardDrive, ShieldCheck, Users } from 'lucide-react';
import { formatBytes, JOB_STATUS_LABELS } from '../../data/demoData';
import { DemoUser, EpisodeJob, UserRole } from '../../types/translator';

interface AdminViewProps {
  users: DemoUser[];
  jobs: EpisodeJob[];
  onChangeUserRole: (userId: string, role: UserRole) => void;
  onToggleUserStatus: (userId: string) => void;
}

export const AdminView: React.FC<AdminViewProps> = ({
  users,
  jobs,
  onChangeUserRole,
  onToggleUserStatus,
}) => {
  const totalStorage = users.reduce((acc, u) => acc + u.storageUsedBytes, 0);
  const runningJobs = jobs.filter(
    (j) => j.status !== 'Completed' && j.status !== 'Failed'
  ).length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold text-slate-50">
          Trang quản trị Admin
        </h1>
        <p className="text-sm text-slate-400 mt-1">
          Phân quyền người dùng, giám sát hàng đợi toàn hệ thống và kiểm soát dung lượng lưu trữ miễn phí.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="p-5 bg-[#0D1224] border border-slate-800/80 rounded-xl space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Tổng tài khoản</span>
            <Users className="h-4 w-4 text-blue-400" />
          </div>
          <div className="font-mono text-2xl font-semibold text-slate-50">
            {users.length}
          </div>
        </div>

        <div className="p-5 bg-[#0D1224] border border-slate-800/80 rounded-xl space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Tác vụ đang xử lý toàn hệ thống</span>
            <ShieldCheck className="h-4 w-4 text-violet-400" />
          </div>
          <div className="font-mono text-2xl font-semibold text-slate-50">
            {runningJobs}
          </div>
        </div>

        <div className="p-5 bg-[#0D1224] border border-slate-800/80 rounded-xl space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Tổng lưu trữ Backblaze B2 (Hạn mức 10 GB)</span>
            <HardDrive className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="font-mono text-2xl font-semibold text-slate-50">
            {formatBytes(totalStorage)}
          </div>
        </div>
      </div>

      <div className="bg-[#0D1224] border border-slate-800/80 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800/80">
          <h2 className="font-display text-base font-semibold text-slate-100">
            Danh sách người dùng & Phân quyền
          </h2>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800/80 text-xs text-slate-400">
                <th className="py-3 px-5 font-medium">Người dùng</th>
                <th className="py-3 px-4 font-medium">Dung lượng dùng</th>
                <th className="py-3 px-4 font-medium">Tác vụ tháng</th>
                <th className="py-3 px-4 font-medium">Vai trò</th>
                <th className="py-3 px-5 font-medium text-right">Trạng thái</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-sm">
              {users.map((u) => (
                <tr key={u.id} className="hover:bg-slate-800/20">
                  <td className="py-3.5 px-5">
                    <div className="font-medium text-slate-100">{u.name}</div>
                    <div className="text-xs text-slate-400">{u.email}</div>
                  </td>
                  <td className="py-3.5 px-4 font-mono text-xs text-slate-300">
                    {formatBytes(u.storageUsedBytes)} / {formatBytes(u.storageLimitBytes)}
                  </td>
                  <td className="py-3.5 px-4 font-mono text-xs text-slate-300">
                    {u.jobsThisMonth} / {u.maxJobsPerMonth}
                  </td>
                  <td className="py-3.5 px-4">
                    <select
                      value={u.role}
                      onChange={(e) =>
                        onChangeUserRole(u.id, e.target.value as UserRole)
                      }
                      className="px-2.5 py-1 text-xs bg-[#070913] border border-slate-800 rounded text-slate-100"
                    >
                      <option value="user">User</option>
                      <option value="admin">Admin</option>
                    </select>
                  </td>
                  <td className="py-3.5 px-5 text-right">
                    <button
                      type="button"
                      onClick={() => onToggleUserStatus(u.id)}
                      className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                        u.status === 'active'
                          ? 'bg-emerald-600/20 text-emerald-300 hover:bg-emerald-600/30'
                          : 'bg-rose-600/20 text-rose-300 hover:bg-rose-600/30'
                      }`}
                    >
                      {u.status === 'active' ? 'Đang hoạt động' : 'Đang khóa'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="bg-[#0D1224] border border-slate-800/80 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800/80">
          <h2 className="font-display text-base font-semibold text-slate-100">
            Hàng đợi xử lý toàn hệ thống ({jobs.length} tác vụ)
          </h2>
        </div>
        <div className="divide-y divide-slate-800/60">
          {jobs.map((job) => (
            <div
              key={job.id}
              className="px-5 py-3 flex flex-wrap items-center justify-between gap-2 text-xs"
            >
              <span className="text-slate-200 font-medium">
                {job.episodeTitle}
              </span>
              <span className="font-mono text-slate-400">
                {JOB_STATUS_LABELS[job.status]} · {formatBytes(job.fileSizeBytes)}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
