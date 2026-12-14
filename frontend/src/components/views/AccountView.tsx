import React, { useEffect, useState } from 'react';
import { HardDrive, RotateCcw, Shield, UserCheck } from 'lucide-react';
import { formatBytes } from '../../data/demoData';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import { DemoUser } from '../../types/translator';

interface AccountViewProps {
  currentUser: DemoUser;
  onUpdateProfile: (name: string) => void;
  onOpenAuth: () => void;
  onResetDemoData: () => void;
}

export const AccountView: React.FC<AccountViewProps> = ({
  currentUser,
  onUpdateProfile,
  onOpenAuth,
  onResetDemoData,
}) => {
  const [name, setName] = useState(currentUser.name);
  const [newPassword, setNewPassword] = useState('');
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setName(currentUser.name);
  }, [currentUser.name]);

  const storagePercent = Math.min(
    100,
    Math.round((currentUser.storageUsedBytes / currentUser.storageLimitBytes) * 100)
  );

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavedMsg(null);
    setErrorMsg(null);
    if (!name.trim()) return;

    onUpdateProfile(name.trim());

    if (isSupabaseConfigured && supabase && newPassword.trim()) {
      if (newPassword.trim().length < 6) {
        setErrorMsg('Mật khẩu mới phải có tối thiểu 6 ký tự.');
        return;
      }
      const { error } = await supabase.auth.updateUser({
        password: newPassword.trim(),
      });
      if (error) {
        setErrorMsg(`Không thể đổi mật khẩu: ${error.message}`);
        return;
      }
      setNewPassword('');
      setSavedMsg('Đã cập nhật hồ sơ và mật khẩu mới trên Supabase.');
      return;
    }

    setNewPassword('');
    setSavedMsg(
      isSupabaseConfigured
        ? 'Đã cập nhật thông tin tài khoản vào cơ sở dữ liệu Supabase.'
        : 'Đã cập nhật thông tin tài khoản trong phiên Demo.'
    );
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold text-slate-50">
          Quản lý tài khoản
        </h1>
        <p className="text-sm text-slate-400 mt-1">
          Cập nhật hồ sơ cá nhân, theo dõi hạn mức dung lượng và bảo mật tài khoản.
        </p>
      </div>

      {savedMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-950/35 border border-emerald-700/50 text-xs text-emerald-200">
          {savedMsg}
        </div>
      )}

      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-rose-950/35 border border-rose-700/50 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="p-5 bg-[#0D1224] border border-slate-800/80 rounded-xl space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-400">
              Dung lượng lưu trữ tạm thời
            </span>
            <HardDrive className="h-4 w-4 text-blue-400" />
          </div>
          <div className="font-mono text-xl font-semibold text-slate-100">
            {formatBytes(currentUser.storageUsedBytes)} /{' '}
            {formatBytes(currentUser.storageLimitBytes)}
          </div>
          <div className="h-2 w-full bg-[#070913] rounded-full overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-blue-600 to-violet-500"
              style={{ width: `${storagePercent}%` }}
            />
          </div>
          <p className="text-xs text-slate-500">
            File video gốc và file tạm sẽ tự động dọn dẹp định kỳ sau 72 giờ để tối ưu gói miễn phí.
          </p>
        </div>

        <div className="p-5 bg-[#0D1224] border border-slate-800/80 rounded-xl space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-400">
              Quyền & Hạn mức tháng
            </span>
            <Shield className="h-4 w-4 text-violet-400" />
          </div>
          <div className="font-mono text-xl font-semibold text-slate-100">
            {currentUser.jobsThisMonth} / {currentUser.maxJobsPerMonth} tác vụ
          </div>
          <div className="text-xs text-slate-300">
            Vai trò hiện tại:{' '}
            <strong className="text-blue-300">
              {currentUser.role === 'admin' ? 'Admin (Quản trị viên)' : 'User (Người dùng)'}
            </strong>
          </div>
          <button
            type="button"
            onClick={onOpenAuth}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 rounded-lg"
          >
            <UserCheck className="h-3.5 w-3.5" />
            <span>{isSupabaseConfigured ? 'Đổi tài khoản' : 'Chuyển đổi tài khoản Demo'}</span>
          </button>
        </div>
      </div>

      <form
        onSubmit={handleSave}
        className="p-6 bg-[#0D1224] border border-slate-800/80 rounded-xl space-y-4"
      >
        <h2 className="font-display text-base font-semibold text-slate-100">
          Thông tin hồ sơ
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Họ và tên hiển thị
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2.5 text-sm bg-[#070913] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Email đăng nhập
            </label>
            <input
              type="email"
              readOnly
              value={currentUser.email}
              className="w-full px-3 py-2.5 text-sm bg-[#070913]/60 border border-slate-800 rounded-lg text-slate-400"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-300 mb-1.5">
            Đổi mật khẩu mới (tùy chọn)
          </label>
          <input
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="Nhập mật khẩu mới nếu muốn thay đổi (tối thiểu 6 ký tự)"
            className="w-full px-3 py-2.5 text-sm bg-[#070913] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          {!isSupabaseConfigured ? (
            <button
              type="button"
              onClick={onResetDemoData}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-300 bg-slate-800/80 hover:bg-slate-800 rounded-lg"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Khôi phục dữ liệu mẫu ban đầu</span>
            </button>
          ) : (
            <div className="text-xs text-slate-400">
              Dữ liệu được đồng bộ an toàn trên Supabase PostgreSQL.
            </div>
          )}

          <button
            type="submit"
            className="px-5 py-2.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors"
          >
            Lưu thay đổi
          </button>
        </div>
      </form>
    </div>
  );
};
