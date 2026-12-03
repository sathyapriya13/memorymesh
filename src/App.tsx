import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  LayoutGrid,
  Database,
  GitCompare,
  Network,
  History,
  Sparkles,
  BarChart2,
  Settings,
  Plus,
  Sun,
  Moon,
  Menu,
  X,
  Search,
  Bell,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { api, type HealthInfo, type EnrichedConflict } from './api/client';
import type { AnalyticsSummary } from './types/memory';
import { OverviewPage } from './components/OverviewPage';
import { MemoryExplorerPage } from './components/MemoryExplorerPage';
import { ConflictCenterPage } from './components/ConflictCenterPage';
import { TimelinePage } from './components/TimelinePage';
import { KnowledgeGraphPage } from './components/KnowledgeGraphPage';
import { ChatPage } from './components/ChatPage';
import { AnalyticsPage } from './components/AnalyticsPage';
import { SettingsPage } from './components/SettingsPage';
import { IngestModal } from './components/IngestModal';

export type NavTab =
  | 'overview'
  | 'explorer'
  | 'conflicts'
  | 'graph'
  | 'timeline'
  | 'chat'
  | 'analytics'
  | 'settings';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: React.ReactNode }> = [
  { id: 'overview', label: 'Overview', icon: <LayoutGrid className="w-4 h-4 shrink-0" /> },
  { id: 'explorer', label: 'Memories', icon: <Database className="w-4 h-4 shrink-0" /> },
  { id: 'conflicts', label: 'Conflicts', icon: <GitCompare className="w-4 h-4 shrink-0" /> },
  { id: 'graph', label: 'Knowledge Graph', icon: <Network className="w-4 h-4 shrink-0" /> },
  { id: 'timeline', label: 'Timeline', icon: <History className="w-4 h-4 shrink-0" /> },
  { id: 'chat', label: 'AI Assistant', icon: <Sparkles className="w-4 h-4 shrink-0" /> },
  { id: 'analytics', label: 'Analytics', icon: <BarChart2 className="w-4 h-4 shrink-0" /> },
  { id: 'settings', label: 'Settings', icon: <Settings className="w-4 h-4 shrink-0" /> },
];

const MemoryMeshLogo: React.FC<{ className?: string }> = ({ className = 'w-6 h-6' }) => (
  <svg viewBox="0 0 28 28" fill="none" className={className} aria-hidden="true">
    <rect
      x="1"
      y="1"
      width="26"
      height="26"
      rx="7"
      className="fill-[#11141C] stroke-white/15"
      strokeWidth="1.2"
    />
    <path
      d="M8.5 18.5V9.5L14 14.5L19.5 9.5V18.5"
      stroke="url(#mm-grad)"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <circle cx="8.5" cy="9.5" r="1.6" fill="#60A5FA" />
    <circle cx="19.5" cy="9.5" r="1.6" fill="#A78BFA" />
    <circle cx="14" cy="14.5" r="1.6" fill="#818CF8" />
    <defs>
      <linearGradient id="mm-grad" x1="8" y1="9" x2="20" y2="19" gradientUnits="userSpaceOnUse">
        <stop stopColor="#3B82F6" />
        <stop offset="1" stopColor="#8B5CF6" />
      </linearGradient>
    </defs>
  </svg>
);

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [darkMode, setDarkMode] = useState(true);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [ingestOpen, setIngestOpen] = useState(false);
  const [ingestInitialMode, setIngestInitialMode] = useState<'single' | 'batch'>('single');
  const [globalSearch, setGlobalSearch] = useState('');
  const [explorerSearchSeed, setExplorerSearchSeed] = useState('');
  const [explorerMemorySeed, setExplorerMemorySeed] = useState<string | null>(null);
  const [conflictIdSeed, setConflictIdSeed] = useState<string | null>(null);
  const [timelineSubjectSeed, setTimelineSubjectSeed] = useState('');
  const [notifOpen, setNotifOpen] = useState(false);
  const [pendingConflicts, setPendingConflicts] = useState<EnrichedConflict[]>([]);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [analytics, setAnalytics] = useState<AnalyticsSummary | null>(null);
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshTrigger, setRefreshTrigger] = useState(0);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  // Cmd+K / Ctrl+K focuses global search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const loadSummary = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [a, h, confRes] = await Promise.all([
        api.getAnalytics(),
        api.getHealth(),
        api.listConflicts('PENDING'),
      ]);
      setAnalytics(a);
      setHealth(h);
      setPendingConflicts(confRes.conflicts);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to connect to MemoryMesh API');
      setHealth(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSummary();
  }, [loadSummary, refreshTrigger]);

  const triggerRefresh = () => setRefreshTrigger((n) => n + 1);

  const openIngest = (mode: 'single' | 'batch' = 'single') => {
    setIngestInitialMode(mode);
    setIngestOpen(true);
  };

  const handleGlobalSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setExplorerMemorySeed(null);
    setExplorerSearchSeed(globalSearch.trim());
    setActiveTab('explorer');
  };

  const activeNav = NAV_ITEMS.find((n) => n.id === activeTab)!;
  const pendingCount = analytics?.counts.pending_verification ?? pendingConflicts.length;
  const backendConnected = health?.status === 'ok';

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-[#090B10] text-slate-900 dark:text-slate-100 selection:bg-blue-500/30">
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/70 backdrop-blur-xs lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Narrow Linear-style Left Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex flex-col border-r border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#0C0E15] transition-all duration-200 ease-out lg:static lg:translate-x-0 ${
          sidebarCollapsed ? 'lg:w-[64px]' : 'lg:w-[228px]'
        } w-[228px] ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}`}
      >
        {/* Brand Header */}
        <div className="h-14 flex items-center justify-between px-3.5 border-b border-slate-200 dark:border-white/[0.06]">
          <button
            type="button"
            onClick={() => setActiveTab('overview')}
            className="flex items-center gap-2.5 min-w-0 text-left focus-visible:outline-none"
          >
            <MemoryMeshLogo className="w-7 h-7 shrink-0" />
            {!sidebarCollapsed && (
              <span className="text-[14px] font-semibold tracking-tight text-slate-900 dark:text-slate-50 truncate">
                MemoryMesh
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close navigation"
            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.05] lg:hidden"
          >
            <X className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="hidden lg:inline-flex p-1.5 rounded-md text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.05] transition-colors"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="w-3.5 h-3.5" />
            ) : (
              <PanelLeftClose className="w-3.5 h-3.5" />
            )}
          </button>
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 px-2.5 py-3 space-y-0.5 overflow-y-auto" aria-label="Main navigation">
          {NAV_ITEMS.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                title={sidebarCollapsed ? item.label : undefined}
                onClick={() => {
                  setActiveTab(item.id);
                  setSidebarOpen(false);
                }}
                className={`group relative w-full flex items-center ${
                  sidebarCollapsed ? 'lg:justify-center' : 'justify-between'
                } gap-2.5 px-2.5 py-2 rounded-lg text-[13px] font-medium transition-all duration-150 whitespace-nowrap ${
                  isActive
                    ? 'bg-slate-100 dark:bg-[#11141C] text-slate-950 dark:text-white shadow-[inset_0_0_0_1px_rgba(0,0,0,0.06)] dark:shadow-[inset_0_0_0_1px_rgba(255,255,255,0.08)]'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 hover:bg-slate-100/70 dark:hover:bg-white/[0.03]'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <span
                    className={`transition-colors ${
                      isActive
                        ? 'text-blue-600 dark:text-blue-400'
                        : 'text-slate-400 dark:text-slate-500 group-hover:text-slate-600 dark:group-hover:text-slate-300'
                    }`}
                  >
                    {item.icon}
                  </span>
                  {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                </span>

                {!sidebarCollapsed && item.id === 'conflicts' && pendingCount > 0 && (
                  <span className="font-mono tabular-nums text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                    {pendingCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Minimal Footer: Tagline & Operator */}
        <div className="p-3 border-t border-slate-200 dark:border-white/[0.06] space-y-3">
          {!sidebarCollapsed && (
            <div className="px-1.5 space-y-1">
              <div className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-500">
                Intelligence that remembers. Reasoning that evolves.
              </div>
              <div className="flex items-center gap-1.5 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    backendConnected ? 'bg-emerald-500' : 'bg-rose-500'
                  }`}
                />
                <span className="truncate">
                  {backendConnected ? health?.reasoning_engine : 'API offline'}
                </span>
              </div>
            </div>
          )}

          <div
            className={`flex items-center ${
              sidebarCollapsed ? 'lg:justify-center' : 'justify-between'
            } gap-2 px-1.5 py-1 rounded-lg`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-7 h-7 rounded-md bg-slate-200 dark:bg-[#161B26] border border-slate-300/60 dark:border-white/[0.08] text-slate-700 dark:text-slate-200 flex items-center justify-center text-[11px] font-semibold shrink-0">
                SR
              </div>
              {!sidebarCollapsed && (
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-900 dark:text-slate-200 truncate">
                    Sathya Rao
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-500 truncate">
                    Workspace Owner
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content Workspace */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Crisp Single-Line Top Bar */}
        <header className="sticky top-0 z-20 h-14 flex items-center justify-between gap-4 px-5 lg:px-8 border-b border-slate-200 dark:border-white/[0.07] bg-white/85 dark:bg-[#090B10]/85 backdrop-blur-md">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open navigation"
              className="p-2 rounded-lg border border-slate-200 dark:border-white/[0.08] text-slate-600 dark:text-slate-300 lg:hidden"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2 text-xs min-w-0">
              <span className="text-slate-400 dark:text-slate-500 hidden sm:inline">
                MemoryMesh
              </span>
              <span className="text-slate-300 dark:text-slate-700 hidden sm:inline">/</span>
              <span className="text-[13px] font-medium text-slate-900 dark:text-slate-100 truncate">
                {activeNav.label}
              </span>
            </div>
          </div>

          {/* Command-Style Search */}
          <form
            onSubmit={handleGlobalSearchSubmit}
            className="hidden md:flex items-center flex-1 max-w-sm relative"
          >
            <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-3 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={globalSearch}
              onChange={(e) => setGlobalSearch(e.target.value)}
              placeholder="Search memories, entities, sources..."
              aria-label="Global memory search"
              className="w-full pl-8 pr-12 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#11141C] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-blue-500/70 transition-colors"
            />
            <kbd className="hidden lg:inline-flex items-center px-1.5 py-0.5 text-[10px] font-mono text-slate-400 dark:text-slate-500 bg-white dark:bg-[#090B10] border border-slate-200 dark:border-white/[0.08] rounded absolute right-2 pointer-events-none">
              ⌘K
            </kbd>
          </form>

          {/* Right Controls */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((o) => !o)}
                aria-label="Conflict notifications"
                className="relative p-2 rounded-lg border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11141C] text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-white/15 transition-colors"
              >
                <Bell className="w-3.5 h-3.5" />
                {pendingCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-amber-500 text-slate-950 font-mono text-[10px] font-bold flex items-center justify-center tabular-nums">
                    {pendingCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#11141C] shadow-2xl p-3 space-y-2 z-50">
                  <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-white/[0.07]">
                    <span className="text-xs font-medium text-slate-900 dark:text-slate-100">
                      Pending Verifications ({pendingCount})
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setNotifOpen(false);
                        setActiveTab('conflicts');
                      }}
                      className="text-xs text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      Open Conflicts
                    </button>
                  </div>
                  {pendingConflicts.length === 0 ? (
                    <div className="py-4 text-center text-xs text-slate-500 dark:text-slate-400">
                      No unresolved conflicts awaiting review.
                    </div>
                  ) : (
                    <div className="space-y-1.5 max-h-60 overflow-y-auto">
                      {pendingConflicts.slice(0, 5).map((c) => (
                        <button
                          key={c.conflict_id}
                          type="button"
                          onClick={() => {
                            setNotifOpen(false);
                            setActiveTab('conflicts');
                          }}
                          className="w-full text-left p-2.5 rounded-lg bg-slate-50 dark:bg-[#090B10] border border-slate-200 dark:border-white/[0.07] hover:border-amber-500/50 transition-colors"
                        >
                          <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                            {c.candidate_payload.subject} · {c.candidate_payload.object}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 font-mono truncate">
                            {c.conflict_type} · {c.candidate_payload.source_id}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
              className="p-2 rounded-lg border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11141C] text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-white/15 transition-colors"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </button>

            <button
              type="button"
              onClick={() => openIngest('single')}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-gradient-to-b from-blue-500 to-blue-600 hover:from-blue-400 hover:to-blue-600 text-white text-xs font-medium shadow-[0_1px_12px_rgba(59,130,246,0.3)] transition-all whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              New Memory
            </button>
          </div>
        </header>

        {/* Page Viewport with Smooth Micro-Transition */}
        <main className="flex-1 px-5 py-6 lg:px-8 lg:py-7 max-w-[1440px] w-full mx-auto">
          {error && (
            <div className="mb-6 rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            >
              {activeTab === 'overview' && (
                <OverviewPage
                  analytics={analytics}
                  health={health}
                  loading={loading}
                  refreshTrigger={refreshTrigger}
                  onRefresh={triggerRefresh}
                  onNavigate={(tab) => setActiveTab(tab as NavTab)}
                  onOpenIngest={openIngest}
                />
              )}
              {activeTab === 'explorer' && (
                <MemoryExplorerPage
                  refreshTrigger={refreshTrigger}
                  initialSearch={explorerSearchSeed}
                  initialMemoryId={explorerMemorySeed}
                  onChanged={triggerRefresh}
                />
              )}
              {activeTab === 'conflicts' && (
                <ConflictCenterPage
                  refreshTrigger={refreshTrigger}
                  initialConflictId={conflictIdSeed}
                  onResolved={triggerRefresh}
                />
              )}
              {activeTab === 'graph' && <KnowledgeGraphPage refreshTrigger={refreshTrigger} />}
              {activeTab === 'timeline' && (
                <TimelinePage
                  refreshTrigger={refreshTrigger}
                  initialSubject={timelineSubjectSeed}
                />
              )}
              {activeTab === 'chat' && (
                <ChatPage
                  onViewMemoryDetails={(memoryId) => {
                    setExplorerSearchSeed('');
                    setExplorerMemorySeed(memoryId);
                    setActiveTab('explorer');
                  }}
                  onViewSourceFilter={(sourceId) => {
                    setExplorerMemorySeed(null);
                    setExplorerSearchSeed(sourceId);
                    setActiveTab('explorer');
                  }}
                  onViewHistory={(subject) => {
                    setTimelineSubjectSeed(subject);
                    setActiveTab('timeline');
                  }}
                  onReviewConflict={(conflictId) => {
                    setConflictIdSeed(conflictId);
                    setActiveTab('conflicts');
                  }}
                  onOpenIngest={() => openIngest('single')}
                  onDataMutated={triggerRefresh}
                />
              )}
              {activeTab === 'analytics' && (
                <AnalyticsPage
                  analytics={analytics}
                  refreshTrigger={refreshTrigger}
                  onRefresh={triggerRefresh}
                />
              )}
              {activeTab === 'settings' && (
                <SettingsPage
                  health={health}
                  analytics={analytics}
                  darkMode={darkMode}
                  onToggleDarkMode={() => setDarkMode((d) => !d)}
                  onRefresh={triggerRefresh}
                />
              )}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      <IngestModal
        open={ingestOpen}
        initialMode={ingestInitialMode}
        onClose={() => setIngestOpen(false)}
        onProcessed={triggerRefresh}
      />
    </div>
  );
}
