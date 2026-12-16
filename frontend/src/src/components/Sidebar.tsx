import React from 'react';
import {
  Clapperboard,
  FolderKanban,
  History,
  LayoutDashboard,
  LogOut,
  Mic,
  PlusCircle,
  ShieldCheck,
  Subtitles,
  UserCog,
  X,
} from 'lucide-react';
import { DemoUser, NavPage } from '../types/translator';

interface SidebarProps {
  activePage: NavPage;
  onNavigate: (page: NavPage) => void;
  currentUser: DemoUser;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onOpenAuth: () => void;
  onLogout: () => void;
}

interface NavItem {
  id: NavPage;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  adminOnly?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'translate-new', label: 'Dịch video mới', icon: PlusCircle },
  { id: 'projects', label: 'Danh sách dự án', icon: FolderKanban },
  { id: 'subtitle-editor', label: 'Trình chỉnh sửa phụ đề', icon: Subtitles },
  { id: 'voiceover', label: 'Quản lý thuyết minh', icon: Mic },
  { id: 'history', label: 'Lịch sử xử lý', icon: History },
  { id: 'account', label: 'Quản lý tài khoản', icon: UserCog },
  { id: 'admin', label: 'Trang quản trị Admin', icon: ShieldCheck, adminOnly: true },
];

export const Sidebar: React.FC<SidebarProps> = ({
  activePage,
  onNavigate,
  currentUser,
  mobileOpen,
  onCloseMobile,
  onOpenAuth,
  onLogout,
}) => {
  const visibleItems = NAV_ITEMS.filter(
    (item) => !item.adminOnly || currentUser.role === 'admin'
  );

  const handleSelect = (page: NavPage) => {
    onNavigate(page);
    onCloseMobile();
  };

  const sidebarContent = (
    <div className="flex h-full flex-col bg-[#0A0E1C] border-r border-slate-800/80">
      <div className="flex items-center justify-between px-5 py-5 border-b border-slate-800/70">
        <button
          type="button"
          onClick={() => handleSelect('dashboard')}
          className="flex items-center gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-lg"
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-blue-600 to-violet-600 text-white">
            <Clapperboard className="h-5 w-5" />
          </span>
          <span className="font-display text-base font-semibold tracking-tight text-slate-50 whitespace-nowrap">
            AI Movie Translator
          </span>
        </button>

        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Đóng menu"
          className="lg:hidden p-2 text-slate-400 hover:text-slate-100 rounded-lg"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1" aria-label="Điều hướng chính">
        {visibleItems.map((item) => {
          const Icon = item.icon;
          const isActive =
            activePage === item.id ||
            (item.id === 'projects' && activePage === 'project-detail');
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelect(item.id)}
              className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                isActive
                  ? 'bg-blue-600/15 text-blue-300 border border-blue-500/30'
                  : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50 border border-transparent'
              }`}
            >
              <Icon
                className={`h-4 w-4 shrink-0 ${
                  isActive ? 'text-blue-400' : 'text-slate-500'
                }`}
              />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-slate-800/70 space-y-3">
        <div className="space-y-1">
          <div className="text-sm font-medium text-slate-100 truncate">
            {currentUser.name}
          </div>
          <div className="flex items-center gap-1.5 text-xs text-slate-400 truncate">
            <span>{currentUser.role === 'admin' ? 'Admin' : 'Thành viên'}</span>
            <span aria-hidden="true">·</span>
            <span className="truncate">{currentUser.email}</span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenAuth}
            className="flex-1 px-3 py-2 text-xs font-medium text-slate-200 bg-slate-800/80 hover:bg-slate-800 border border-slate-700/70 rounded-lg transition-colors whitespace-nowrap"
          >
            Đổi tài khoản
          </button>
          <button
            type="button"
            onClick={onLogout}
            title="Đăng xuất phiên Demo"
            className="p-2 text-slate-400 hover:text-rose-400 hover:bg-slate-800/70 border border-slate-800 rounded-lg transition-colors"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block lg:w-[264px] lg:shrink-0 lg:h-screen lg:sticky lg:top-0">
        {sidebarContent}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-xs"
            onClick={onCloseMobile}
          />
          <div className="relative z-10 w-[272px] max-w-[85vw] h-full">
            {sidebarContent}
          </div>
        </div>
      )}
    </>
  );
};
