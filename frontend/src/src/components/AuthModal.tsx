import React, { useState } from 'react';
import { KeyRound, Lock, Mail, User, X } from 'lucide-react';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { DemoUser } from '../types/translator';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  users: DemoUser[];
  onLoginUser: (user: DemoUser) => void;
  onRegisterUser: (name: string, email: string) => void;
  onSupabaseSignedIn: (userId: string) => void;
}

type AuthTab = 'login' | 'register' | 'forgot';

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  onClose,
  users,
  onLoginUser,
  onRegisterUser,
  onSupabaseSignedIn,
}) => {
  const [tab, setTab] = useState<AuthTab>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);

    if (isSupabaseConfigured && supabase) {
      setLoading(true);
      const { data, error: authErr } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      setLoading(false);
      if (authErr || !data.user) {
        setError(authErr?.message || 'Email hoặc mật khẩu chưa đúng.');
        return;
      }
      onSupabaseSignedIn(data.user.id);
      onClose();
      return;
    }

    const matched = users.find(
      (u) => u.email.toLowerCase() === email.trim().toLowerCase()
    );
    if (!matched) {
      setError(
        'Không tìm thấy tài khoản này trong dữ liệu Demo. Bạn có thể chọn nhanh tài khoản mẫu bên dưới.'
      );
      return;
    }
    if (matched.status === 'restricted') {
      setError('Tài khoản này đang bị tạm khóa bởi Admin.');
      return;
    }
    onLoginUser(matched);
    onClose();
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);

    if (!name.trim() || !email.trim() || password.length < 6) {
      setError('Vui lòng nhập họ tên, email hợp lệ và mật khẩu tối thiểu 6 ký tự.');
      return;
    }

    if (isSupabaseConfigured && supabase) {
      setLoading(true);
      const { data, error: signUpErr } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          data: { full_name: name.trim() },
        },
      });
      setLoading(false);
      if (signUpErr) {
        setError(signUpErr.message);
        return;
      }
      if (data.session && data.user) {
        onSupabaseSignedIn(data.user.id);
        onClose();
      } else {
        setFeedback(
          'Đăng ký thành công! Vui lòng kiểm tra hộp thư email để xác nhận trước khi đăng nhập.'
        );
      }
      return;
    }

    onRegisterUser(name.trim(), email.trim());
    onClose();
  };

  const handleForgot = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    if (!email.trim()) {
      setError('Vui lòng nhập email đã đăng ký.');
      return;
    }

    if (isSupabaseConfigured && supabase) {
      setLoading(true);
      const { error: resetErr } = await supabase.auth.resetPasswordForEmail(
        email.trim(),
        { redirectTo: window.location.origin }
      );
      setLoading(false);
      if (resetErr) {
        setError(resetErr.message);
        return;
      }
      setFeedback(
        `Đã gửi liên kết đặt lại mật khẩu tới ${email.trim()}. Hãy kiểm tra cả hộp thư Spam.`
      );
      return;
    }

    setFeedback(
      `DEMO: Khi gắn biến môi trường Supabase, liên kết đặt lại mật khẩu thật sẽ được gửi về ${email.trim()}.`
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs">
      <div className="w-full max-w-md bg-[#0D1224] border border-slate-800 rounded-xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-50">
              {isSupabaseConfigured
                ? 'Đăng nhập tài khoản'
                : 'Tài khoản hệ thống (Demo)'}
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              {isSupabaseConfigured
                ? 'Xác thực an toàn qua Supabase Auth & Row Level Security'
                : 'Chế độ Demo cục bộ (chưa gắn cấu hình Supabase)'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="p-2 text-slate-400 hover:text-slate-100 rounded-lg"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          <div className="grid grid-cols-3 gap-1 p-1 bg-[#070913] border border-slate-800 rounded-lg">
            {(
              [
                { id: 'login', label: 'Đăng nhập' },
                { id: 'register', label: 'Đăng ký' },
                { id: 'forgot', label: 'Quên mật khẩu' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  setError(null);
                  setFeedback(null);
                }}
                className={`py-2 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  tab === item.id
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {error && (
            <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
              {error}
            </div>
          )}

          {feedback && (
            <div className="p-3 rounded-lg bg-blue-500/10 border border-blue-500/30 text-xs text-blue-200">
              {feedback}
            </div>
          )}

          {tab === 'login' && (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Email
                </label>
                <div className="relative">
                  <Mail className="h-4 w-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="email@cuaban.com"
                    className="w-full pl-9 pr-3 py-2.5 text-sm bg-[#070913] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Mật khẩu
                </label>
                <div className="relative">
                  <Lock className="h-4 w-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    required={isSupabaseConfigured}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full pl-9 pr-3 py-2.5 text-sm bg-[#070913] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-60 rounded-lg transition-colors"
              >
                {loading
                  ? 'Đang xác thực...'
                  : isSupabaseConfigured
                  ? 'Đăng nhập'
                  : 'Đăng nhập vào Demo'}
              </button>

              {!isSupabaseConfigured && (
                <div className="pt-3 border-t border-slate-800/80 space-y-2">
                  <p className="text-xs text-slate-400">
                    Chọn nhanh tài khoản để kiểm tra phân quyền:
                  </p>
                  <div className="grid grid-cols-1 gap-2">
                    {users.slice(0, 2).map((u) => (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() => {
                          onLoginUser(u);
                          onClose();
                        }}
                        className="flex items-center justify-between px-3 py-2 text-left bg-[#070913] hover:bg-slate-800/60 border border-slate-800 rounded-lg transition-colors"
                      >
                        <span className="text-xs font-medium text-slate-200 truncate">
                          {u.name}
                        </span>
                        <span className="text-xs text-blue-400 font-mono shrink-0">
                          {u.role === 'admin' ? 'Vai trò Admin' : 'Vai trò User'}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </form>
          )}

          {tab === 'register' && (
            <form onSubmit={handleRegister} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Họ và tên
                </label>
                <div className="relative">
                  <User className="h-4 w-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Nguyễn Văn A"
                    className="w-full pl-9 pr-3 py-2.5 text-sm bg-[#070913] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Email
                </label>
                <div className="relative">
                  <Mail className="h-4 w-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="email@cuaban.com"
                    className="w-full pl-9 pr-3 py-2.5 text-sm bg-[#070913] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Mật khẩu (tối thiểu 6 ký tự)
                </label>
                <div className="relative">
                  <Lock className="h-4 w-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full pl-9 pr-3 py-2.5 text-sm bg-[#070913] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-60 rounded-lg transition-colors"
              >
                {loading
                  ? 'Đang tạo tài khoản...'
                  : isSupabaseConfigured
                  ? 'Đăng ký tài khoản'
                  : 'Tạo tài khoản Demo'}
              </button>
            </form>
          )}

          {tab === 'forgot' && (
            <form onSubmit={handleForgot} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Email khôi phục
                </label>
                <div className="relative">
                  <KeyRound className="h-4 w-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="email@cuaban.com"
                    className="w-full pl-9 pr-3 py-2.5 text-sm bg-[#070913] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 text-sm font-medium text-white bg-violet-600 hover:bg-violet-500 disabled:opacity-60 rounded-lg transition-colors"
              >
                {loading ? 'Đang gửi...' : 'Gửi yêu cầu đặt lại mật khẩu'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
