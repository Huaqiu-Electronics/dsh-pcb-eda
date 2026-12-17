import React, { useState, useMemo } from 'react';
import {
  Search,
  RefreshCw,
  Plus,
  Store,
  Cpu,
  GitBranch,
  Layers,
  LayoutGrid,
  Folder,
  Settings,
  PanelLeft,
  ChevronLeft,
  Share2,
  Check,
  X,
  FileText,
  ShieldCheck,
  Clock,
  Package,
  SlidersHorizontal,
  FolderPlus,
  ArrowUpRight,
  Sparkles,
  CheckCircle2,
  Info
} from 'lucide-react';

// --- Mock Data based on Screenshots ---

const INITIAL_INSTALLED_PLUGINS = [
  {
    id: '@huaqiu/dsh-analytics',
    name: '@huaqiu/dsh-analytics',
    packageName: '@huaqiu/dsh-analytics',
    description: 'Huaqiu Sensors Analytics integration for DeepSeek Harness',
    version: '0.8.18',
    enabled: true,
    rows: 1,
    source: 'link',
    reviewStatus: null,
    category: 'Tools & Capabilities',
    updatedAt: 'Dec 10, 2026',
    canShare: false,
  },
  {
    id: '@huaqiu/dsh-artifacts',
    name: '@huaqiu/dsh-artifacts',
    packageName: '@huaqiu/dsh-artifacts',
    description: 'Artifact discovery and compact rendering for DSH hardware sessions.',
    version: '0.8.18',
    enabled: true,
    rows: 1,
    source: 'link',
    reviewStatus: null,
    category: 'UI Enhancements',
    updatedAt: 'Dec 11, 2026',
    canShare: false,
  },
  {
    id: '@huaqiu/dsh-auth',
    name: '@huaqiu/dsh-auth',
    packageName: '@huaqiu/dsh-auth',
    description: 'Enterprise authentication & token lifecycle management for Huaqiu workspaces.',
    version: '0.8.18',
    enabled: false,
    rows: 1,
    source: 'link',
    reviewStatus: null,
    category: 'Security & Permissions',
    updatedAt: 'Nov 28, 2026',
    canShare: false,
  },
  {
    id: '@huaqiu/dsh-eda-selection',
    name: '@huaqiu/dsh-eda-selection',
    packageName: '@huaqiu/dsh-eda-selection',
    description: "Ambient 'Current Selection' chip above the DSH composer plus a dynamic system-prompt section describing the focused EDA editor's...",
    version: '0.8.18',
    enabled: true,
    rows: 2,
    source: 'link',
    reviewStatus: null,
    category: 'Workflow & Automation',
    updatedAt: 'Dec 14, 2026',
    canShare: false,
  },
  {
    id: '@huaqiu/dsh-tool-symbol-footprint',
    name: '@huaqiu/dsh-tool-symbol-footprint',
    packageName: '@huaqiu/dsh-tool-symbol-footprint',
    description: 'Automated symbol and PCB footprint generation tools integrated with EDA libraries.',
    version: '0.8.18',
    enabled: true,
    rows: 1,
    source: 'link',
    reviewStatus: null,
    category: 'Tools & Capabilities',
    updatedAt: 'Dec 12, 2026',
    canShare: true,
  },
  {
    id: '@huaqiu/dsh-ui-theme-huaqiu',
    name: '@huaqiu/dsh-ui-theme-huaqiu',
    packageName: '@huaqiu/dsh-ui-theme-huaqiu',
    description: 'Official Huaqiu DSH green-workbench light and dark color palette.',
    version: '0.8.18',
    enabled: false,
    rows: 1,
    source: 'link',
    reviewStatus: null,
    category: 'Themes & Appearance',
    updatedAt: 'Dec 01, 2026',
    canShare: true,
  },
  {
    id: '@huaqiu/dsh-xiaoqiu',
    name: '@huaqiu/dsh-xiaoqiu',
    packageName: '@huaqiu/dsh-xiaoqiu',
    description: 'XiaoQiu AI Hardware Assistant bridge for schematic review and BOM checking.',
    version: '0.8.18',
    enabled: true,
    rows: 1,
    source: 'link',
    reviewStatus: null,
    category: 'Models & Providers',
    updatedAt: 'Dec 15, 2026',
    canShare: true,
  },
  {
    id: '@huaqiu/hardware-artifacts',
    name: '@huaqiu/hardware-artifacts',
    packageName: '@huaqiu/hardware-artifacts',
    description: 'Hardware Engineering host capability: deterministic artifact discovery, installation resolution, native application launch and compact...',
    version: '0.8.18',
    enabled: true,
    rows: 1,
    source: 'link',
    reviewStatus: null,
    category: 'Development & Runtime',
    updatedAt: 'Dec 12, 2026',
    canShare: true,
  },
  {
    id: '@huaqiu/hardware-engineering',
    name: '@huaqiu/hardware-engineering',
    packageName: '@huaqiu/hardware-engineering',
    description: 'Huaqiu Hardware Engineering product bundle: the DSH plugin set that ships with the installation and activates as one profile bundle.',
    version: '0.8.18',
    enabled: true,
    rows: 15,
    source: 'bundled',
    reviewStatus: null,
    category: 'Workflow & Automation',
    updatedAt: 'Dec 16, 2026',
    canShare: true,
  },
  {
    id: 'dsh-plugin-whale-pet',
    name: 'Whale Companion',
    packageName: 'dsh-plugin-whale-pet',
    description: 'Your little whale buddy for work, wins, and well-earned naps.',
    version: '0.2.9',
    enabled: false,
    rows: 1,
    source: 'registry',
    reviewStatus: 'Submitted',
    submittedAt: '2026-12-17T17:06:31.000Z',
    category: 'Just for Fun',
    updatedAt: 'Dec 17, 2026',
    canShare: true,
    shareMeta: {
      size: '501336 bytes',
      filesCount: 27,
      sha: 'SHA-512 dcb6ddf96aa61f7f...',
      files: [
        'ASSETS-LICENSE.md',
        'CHANGELOG.md',
        'COMPATIBILITY.md',
        'FONT-LICENSES.md',
        'LICENSE',
        'README.md',
        'UPGRADE.md',
        'assets/celebrate.svg',
        'assets/error.svg',
        'assets/fonts/OFL-Fredoka.txt',
      ],
    },
  },
];

const DISCOVER_PLUGINS = [
  {
    id: '0-0-user/dsh-plan-note',
    name: '0-0-user/dsh-plan-note',
    packageName: '0-0-user/dsh-plan-note',
    description: 'Inline annotations for DSH plan review: select plan text, comment on any passage, and send one structured review back to the agent.',
    version: '0.1.2',
    date: 'Nov 9, 2026',
    category: 'Docs & Rendering',
  },
  {
    id: '00080000/dsh-project-memory',
    name: '00080000/dsh-project-memory',
    packageName: '00080000/dsh-project-memory',
    description: 'Project memory for dsh with native task-system integration: session todos and file reads auto-condense into cross-session task record...',
    version: '0.7.5',
    date: 'Dec 13, 2026',
    category: 'Memory',
  },
  {
    id: '01Virex/dsh-status-rotator',
    name: '01Virex/dsh-status-rotator',
    packageName: '01Virex/dsh-status-rotator',
    description: 'Rotates the dsh turn-status label through 1059 bilingual phrases with typewriter output, an animated rainbow gradient, danmaku, 12...',
    version: '0.38.0',
    date: 'Oct 26, 2026',
    category: 'Just for Fun',
  },
  {
    id: '01kalival/dsh-timekeeper',
    name: '01kalival/dsh-timekeeper',
    packageName: '01kalival/dsh-timekeeper',
    description: 'Automatic usage-time tracking for DeepSeek Harness with daily/weekly/monthly totals, a year-long heatmap, hourly and weekday...',
    version: '0.3.0',
    date: 'Nov 25, 2026',
    category: 'Usage & Billing',
  },
  {
    id: '030611/dsh-telemetry-redactor',
    name: '030611/dsh-telemetry-redactor',
    packageName: '030611/dsh-telemetry-redactor',
    description: 'Redacts supported secret patterns from the `session-telemetry/record` export copy before configured telemetry backends receive it.',
    version: '0.1.0',
    date: 'Aug 14, 2026',
    category: 'Security & Permissions',
  },
  {
    id: '030611/dsh-verification-receipt',
    name: '030611/dsh-verification-receipt',
    packageName: '030611/dsh-verification-receipt',
    description: 'Writes local JSONL summaries of per-turn tool counts and coarse verification signals without storing prompts, tool arguments, or resul...',
    version: '0.1.0',
    date: 'Aug 14, 2026',
    category: 'Development & Runtime',
  },
  {
    id: '07-dot/dsh-cookie-janitor',
    name: '07-dot/dsh-cookie-janitor',
    packageName: '07-dot/dsh-cookie-janitor',
    description: 'Expires stale dsh-auth sign-in cookies once the Cookie request header passes 4 KiB, so per-port cookie accumulation can never reach...',
    version: '1.0.0',
    date: 'Nov 4, 2026',
    category: 'Security & Permissions',
  },
];

const CATEGORIES = [
  'All',
  'Tools & Capabilities',
  'Workflow & Automation',
  'Development & Runtime',
  'Docs & Rendering',
  'Memory',
  'Models & Providers',
  'Security & Permissions',
  'Themes & Appearance',
  'UI Enhancements',
  'Usage & Billing',
  'Just for Fun',
];

// Reusable Plugin Icon matching the official DSH rounded blue icon card
function PluginIcon({ size = 'md' }) {
  const dims = size === 'lg' ? 'w-12 h-12 rounded-xl' : 'w-10 h-10 rounded-lg';
  const svgDims = size === 'lg' ? 'w-6 h-6' : 'w-5 h-5';
  return (
    <div
      className={`${dims} bg-[#EEF4FF] border border-[#DCE7FE] flex items-center justify-center shrink-0`}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        className={`${svgDims} text-[#3B82F6]`}
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M12 2L14.5 9.5L22 12L14.5 14.5L12 22L9.5 14.5L2 12L9.5 9.5L12 2Z" fill="currentColor" fillOpacity="0.15" />
        <circle cx="8" cy="8" r="1.5" fill="currentColor" />
        <circle cx="16" cy="8" r="1.5" fill="currentColor" />
        <circle cx="8" cy="16" r="1.5" fill="currentColor" />
        <circle cx="16" cy="16" r="1.5" fill="currentColor" />
      </svg>
    </div>
  );
}

// Toggle Switch matching official DSH dark-forest-green pill toggle
function ToggleSwitch({ checked, onChange, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        onChange();
      }}
      className={`relative inline-flex h-[22px] w-[40px] shrink-0 cursor-pointer items-center rounded-full transition-colors duration-200 focus:outline-none ${
        checked ? 'bg-[#2C5E44]' : 'bg-[#D6DCD7]'
      }`}
    >
      <span
        className={`inline-block h-[16px] w-[16px] transform rounded-full bg-white shadow-sm transition-transform duration-200 ${
          checked ? 'translate-x-[21px]' : 'translate-x-[3px]'
        }`}
      />
    </button>
  );
}

export default function App() {
  // Navigation & Workspace State
  const [sidebarActive, setSidebarActive] = useState('plugin-market');
  const [activeTab, setActiveTab] = useState('installed'); // 'installed' | 'discover'
  const [selectedPluginId, setSelectedPluginId] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Plugin Data State
  const [installedPlugins, setInstalledPlugins] = useState(INITIAL_INSTALLED_PLUGINS);
  const [discoverPlugins, setDiscoverPlugins] = useState(DISCOVER_PLUGINS);

  // Share Modal State
  const [shareModalPlugin, setShareModalPlugin] = useState(null);
  const [shareCategory, setShareCategory] = useState('other');
  const [shareNotes, setShareNotes] = useState('');

  // Toast Notification
  const [toast, setToast] = useState(null);

  const showToast = (message) => {
    setToast(message);
    setTimeout(() => setToast(null), 2600);
  };

  // Actions
  const handleRefresh = () => {
    setIsRefreshing(true);
    setTimeout(() => {
      setIsRefreshing(false);
      showToast('Plugin registry synced with fdatasheets.com');
    }, 650);
  };

  const handleTogglePlugin = (id) => {
    setInstalledPlugins((prev) =>
      prev.map((p) => {
        if (p.id === id) {
          const next = !p.enabled;
          showToast(`${p.name} ${next ? 'enabled' : 'disabled'}`);
          return { ...p, enabled: next };
        }
        return p;
      })
    );
  };

  const handleInstallFromDiscover = (plugin) => {
    const alreadyInstalled = installedPlugins.some((p) => p.id === plugin.id);
    if (alreadyInstalled) {
      showToast(`${plugin.name} is already installed`);
      return;
    }
    const newPlugin = {
      id: plugin.id,
      name: plugin.name,
      packageName: plugin.packageName,
      description: plugin.description,
      version: plugin.version,
      enabled: true,
      rows: 1,
      source: 'registry',
      reviewStatus: null,
      category: plugin.category,
      updatedAt: 'Dec 17, 2026',
      canShare: true,
    };
    setInstalledPlugins((prev) => [newPlugin, ...prev]);
    showToast(`Installed ${plugin.name}`);
  };

  const handleOpenShareModal = (plugin, e) => {
    if (e) e.stopPropagation();
    setShareModalPlugin(plugin);
    setShareCategory(plugin.category?.toLowerCase() || 'other');
    setShareNotes('');
  };

  const handleSubmitShare = () => {
    if (!shareModalPlugin) return;
    setInstalledPlugins((prev) =>
      prev.map((p) =>
        p.id === shareModalPlugin.id
          ? {
              ...p,
              reviewStatus: 'Submitted',
              submittedAt: new Date().toISOString(),
            }
          : p
      )
    );
    showToast(`Submitted ${shareModalPlugin.name} for review`);
    setShareModalPlugin(null);
  };

  // Derived Filtered Lists
  const filteredInstalled = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return installedPlugins;
    return installedPlugins.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.packageName.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q)
    );
  }, [installedPlugins, searchQuery]);

  const filteredDiscover = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return discoverPlugins.filter((p) => {
      const matchCat = selectedCategory === 'All' || p.category === selectedCategory;
      const matchQ =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q);
      return matchCat && matchQ;
    });
  }, [discoverPlugins, selectedCategory, searchQuery]);

  const selectedPlugin = useMemo(
    () => installedPlugins.find((p) => p.id === selectedPluginId) || null,
    [installedPlugins, selectedPluginId]
  );

  // Sidebar items (Official "Plugins" item intentionally removed/disabled for our release)
  const navItems = [
    { id: 'footprint', label: 'Footprint Gen', icon: Cpu },
    { id: 'symbol', label: 'Symbol Gen', icon: GitBranch },
    { id: 'schematic', label: 'Schematic Gen', icon: Layers },
    { id: 'plugin-market', label: 'Plugin Market', icon: Store },
    { id: 'more', label: 'More', icon: LayoutGrid },
  ];

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[#FAFBF9] text-[#1F2922] font-sans antialiased">
      {/* LEFT SIDEBAR — Official DSH green-workbench aesthetic */}
      <aside className="flex w-[228px] shrink-0 flex-col border-r border-[#DFE5DF] bg-[#EAF0EA] select-none">
        {/* Brand Header */}
        <div className="flex items-center justify-between px-3.5 py-3.5">
          <div className="flex items-center gap-2">
            <div className="flex h-6 w-6 items-center justify-center rounded-md bg-[#E03131] text-white font-bold text-xs shadow-sm">
              H
            </div>
            <div className="flex items-baseline gap-1.5">
              <span className="text-[14px] font-semibold tracking-tight text-[#1E2A22]">华秋经纬</span>
              <span className="text-[11px] text-[#5C6B60]">硬件工作台</span>
            </div>
          </div>
          <button
            className="rounded-md p-1 text-[#5C6B60] hover:bg-[#DCE4DC] transition-colors"
            title="Toggle sidebar"
          >
            <PanelLeft className="h-4 w-4" />
          </button>
        </div>

        {/* New Session CTA */}
        <div className="px-3 pb-3">
          <button
            onClick={() => {
              setSidebarActive('new-session');
              setSelectedPluginId(null);
            }}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#CFD8D0] bg-[#E2EAE3] px-3 py-2 text-[13px] font-medium text-[#2A392E] hover:bg-[#D7E2D8] transition-colors"
          >
            <Plus className="h-4 w-4 text-[#4A5B4F]" />
            New Session
          </button>
        </div>

        {/* Main Navigation */}
        <nav className="flex flex-col gap-0.5 px-2">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = sidebarActive === item.id;
            return (
              <button
                key={item.id}
                onClick={() => {
                  setSidebarActive(item.id);
                  if (item.id === 'plugin-market') setSelectedPluginId(null);
                }}
                className={`group flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-[13px] transition-colors ${
                  isActive
                    ? 'bg-[#DCE5DD] font-medium text-[#1D3B2A]'
                    : 'text-[#3F4E43] hover:bg-[#E1E9E2]'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <Icon
                    className={`h-4 w-4 ${
                      isActive ? 'text-[#2C5E44]' : 'text-[#5C6B60] group-hover:text-[#2C5E44]'
                    }`}
                  />
                  <span>{item.label}</span>
                </div>
                {/* Official active pattern indicator */}
                {isActive && <Check className="h-3.5 w-3.5 text-[#2C5E44]" strokeWidth={2.5} />}
              </button>
            );
          })}
        </nav>

        {/* Workspaces Section */}
        <div className="mt-6 flex items-center justify-between px-4 pb-1.5">
          <span className="text-[11px] font-medium text-[#6C7B70]">Workspaces</span>
          <div className="flex items-center gap-1.5 text-[#6C7B70]">
            <Search className="h-3.5 w-3.5 cursor-pointer hover:text-[#2C5E44]" />
            <SlidersHorizontal className="h-3.5 w-3.5 cursor-pointer hover:text-[#2C5E44]" />
            <FolderPlus className="h-3.5 w-3.5 cursor-pointer hover:text-[#2C5E44]" />
          </div>
        </div>
        <div className="flex flex-col gap-0.5 px-2 text-[13px] text-[#3F4E43]">
          <div className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-[#E1E9E2] cursor-pointer">
            <Folder className="h-4 w-4 text-[#5C6B60]" />
            <span className="truncate">pcb_projects</span>
          </div>
          <div className="rounded-lg pl-8 pr-2.5 py-1 text-[12px] text-[#5C6B60] hover:bg-[#E1E9E2] cursor-pointer">
            New Session
          </div>
          <div className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-[#E1E9E2] cursor-pointer">
            <Folder className="h-4 w-4 text-[#5C6B60]" />
            <span className="truncate">Default workspace</span>
          </div>
        </div>

        {/* Footer User & Settings */}
        <div className="mt-auto border-t border-[#DFE5DF] p-2">
          <div className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 hover:bg-[#E1E9E2] cursor-pointer">
            <div className="h-6 w-6 rounded-full bg-gradient-to-br from-[#9AB3A2] to-[#567661] flex items-center justify-center text-[10px] font-semibold text-white">
              铁
            </div>
            <span className="text-[13px] font-medium text-[#2A392E]">老铁</span>
          </div>
          <button
            onClick={() => setSidebarActive('settings')}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] text-[#3F4E43] hover:bg-[#E1E9E2]"
          >
            <Settings className="h-4 w-4 text-[#5C6B60]" />
            <span>Settings</span>
          </button>
        </div>
      </aside>

      {/* MAIN WORKSPACE AREA — Full workspace instead of popup dialog */}
      <main className="flex flex-1 flex-col overflow-hidden bg-[#FAFBF9]">
        {sidebarActive !== 'plugin-market' ? (
          <div className="flex flex-1 flex-col items-center justify-center text-center p-8">
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EAF0EA] text-[#2C5E44]">
              <Sparkles className="h-6 w-6" />
            </div>
            <h2 className="text-lg font-semibold text-[#1F2922]">
              {navItems.find((n) => n.id === sidebarActive)?.label || 'Workspace'}
            </h2>
            <p className="mt-1 max-w-sm text-sm text-[#6C7B70]">
              Select <strong>Plugin Market</strong> in the left sidebar to explore the full-workspace plugin management prototype.
            </p>
            <button
              onClick={() => setSidebarActive('plugin-market')}
              className="mt-5 rounded-lg bg-[#2C5E44] px-4 py-2 text-sm font-medium text-white hover:bg-[#234C37] transition-colors"
            >
              Open Plugin Market
            </button>
          </div>
        ) : (
          <>
            {/* Top Toolbar matching official DSH Plugin page */}
            <header className="flex h-[56px] shrink-0 items-center justify-between border-b border-[#E7ECE8] bg-[#FAFBF9] px-6 lg:px-10">
              <div className="flex items-center gap-6">
                {/* Segmented Tab Control */}
                <div className="flex items-center rounded-lg bg-[#EFF3F0] p-1">
                  <button
                    onClick={() => {
                      setActiveTab('installed');
                      setSelectedPluginId(null);
                    }}
                    className={`rounded-md px-4 py-1 text-[13px] font-medium transition-all ${
                      activeTab === 'installed'
                        ? 'bg-[#E2E8E3] text-[#1D3B2A] shadow-xs'
                        : 'text-[#5C6B60] hover:text-[#1F2922]'
                    }`}
                  >
                    Installed
                    <span className="ml-1.5 text-[11px] text-[#6C7B70]">
                      {installedPlugins.length}
                    </span>
                  </button>
                  <button
                    onClick={() => {
                      setActiveTab('discover');
                      setSelectedPluginId(null);
                    }}
                    className={`rounded-md px-4 py-1 text-[13px] font-medium transition-all ${
                      activeTab === 'discover'
                        ? 'bg-[#E2E8E3] text-[#1D3B2A] shadow-xs'
                        : 'text-[#5C6B60] hover:text-[#1F2922]'
                    }`}
                  >
                    Discover
                  </button>
                </div>

                {/* Market Source Badge (subtle inline link from old dialog) */}
                <a
                  href="#registry"
                  onClick={(e) => {
                    e.preventDefault();
                    showToast('Connected to registry: http://www.fdatasheets.com');
                  }}
                  className="hidden md:flex items-center gap-1 text-[12px] text-[#6C7B70] hover:text-[#2C5E44] transition-colors"
                >
                  <span>http://www.fdatasheets.com</span>
                  <ArrowUpRight className="h-3 w-3" />
                </a>
              </div>

              {/* Right Actions */}
              <div className="flex items-center gap-2.5">
                <button
                  onClick={handleRefresh}
                  className="flex items-center gap-1.5 rounded-lg border border-[#D7DDD8] bg-white px-3 py-1.5 text-[13px] font-medium text-[#2E3C32] hover:bg-[#F3F6F3] transition-colors"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
                <button
                  onClick={() => showToast('Install from local folder / npm package')}
                  className="flex items-center gap-1.5 rounded-lg bg-[#2C5E44] px-3.5 py-1.5 text-[13px] font-medium text-white hover:bg-[#234C37] transition-colors shadow-xs"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add plugin
                </button>
              </div>
            </header>

            {/* Scrollable Content Container */}
            <div className="flex-1 overflow-y-auto px-6 py-6 lg:px-10">
              <div className="mx-auto max-w-[920px]">
                {/* DETAIL VIEW (when clicking a plugin row) */}
                {selectedPlugin ? (
                  <div className="animate-fadeIn">
                    <div className="mb-5 flex items-center gap-3">
                      <button
                        onClick={() => setSelectedPluginId(null)}
                        className="flex items-center gap-1.5 rounded-lg border border-[#D7DDD8] bg-white px-3 py-1.5 text-[13px] font-medium text-[#2E3C32] hover:bg-[#F3F6F3] transition-colors"
                      >
                        <ChevronLeft className="h-4 w-4" />
                        Back
                      </button>
                      <span className="rounded-md bg-[#E7EDE8] px-2.5 py-1 text-[12px] font-medium text-[#3F5346]">
                        Installed
                      </span>
                      {selectedPlugin.reviewStatus && (
                        <span className="rounded-md bg-[#FEF3E2] border border-[#F5D6A3] px-2.5 py-1 text-[12px] font-medium text-[#B4690E]">
                          {selectedPlugin.reviewStatus}
                        </span>
                      )}
                    </div>

                    <div className="rounded-xl border border-[#E2E8E3] bg-white p-6 shadow-xs">
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                        <div className="flex items-start gap-4">
                          <PluginIcon size="lg" />
                          <div>
                            <h1 className="text-xl font-semibold text-[#1F2922]">
                              {selectedPlugin.name}
                            </h1>
                            <p className="mt-0.5 text-[13px] font-mono text-[#6C7B70]">
                              {selectedPlugin.packageName}
                            </p>
                            <p className="mt-3 text-[14px] leading-relaxed text-[#3F4E43]">
                              {selectedPlugin.description}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          <div className="flex items-center gap-2 pr-2 border-r border-[#E7ECE8]">
                            <span className="text-[12px] text-[#5C6B60]">
                              {selectedPlugin.enabled ? 'Enabled' : 'Disabled'}
                            </span>
                            <ToggleSwitch
                              checked={selectedPlugin.enabled}
                              onChange={() => handleTogglePlugin(selectedPlugin.id)}
                              label={`Toggle ${selectedPlugin.name}`}
                            />
                          </div>
                          <button
                            onClick={(e) => handleOpenShareModal(selectedPlugin, e)}
                            className="flex items-center gap-1.5 rounded-lg border border-[#D7DDD8] bg-white px-3 py-1.5 text-[13px] font-medium text-[#2E3C32] hover:bg-[#F3F6F3]"
                          >
                            <Share2 className="h-3.5 w-3.5" />
                            Share
                          </button>
                        </div>
                      </div>

                      <div className="mt-5 flex items-center gap-2 rounded-lg bg-[#F5F8F6] px-3.5 py-2.5 text-[12px] text-[#4E5E53]">
                        <Info className="h-4 w-4 text-[#2C5E44] shrink-0" />
                        <span>
                          Share: installed from a {selectedPlugin.source} package, which can be packaged and submitted to the Huaqiu DSH Plugin Market.
                        </span>
                      </div>

                      {/* Versions Section */}
                      <div className="mt-7">
                        <h3 className="text-[13px] font-semibold text-[#1F2922] mb-2.5">
                          Versions
                        </h3>
                        <div className="flex items-center justify-between rounded-lg border border-[#E2E8E3] px-4 py-3">
                          <div className="flex items-center gap-3">
                            <span className="font-mono text-[13px] font-medium text-[#1F2922]">
                              {selectedPlugin.version}
                            </span>
                            <span className="rounded-md bg-[#DCE5DD] px-2 py-0.5 text-[11px] font-medium text-[#2C5E44]">
                              Installed
                            </span>
                          </div>
                          <span className="text-[12px] text-[#6C7B70]">
                            Updated {selectedPlugin.updatedAt}
                          </span>
                        </div>
                      </div>

                      {/* Review Status Section */}
                      <div className="mt-7">
                        <h3 className="text-[13px] font-semibold text-[#1F2922] mb-2.5">
                          Review status
                        </h3>
                        {selectedPlugin.reviewStatus ? (
                          <div className="rounded-lg border border-[#E2E8E3] bg-[#FAFBF9] p-4">
                            <div className="flex items-center gap-2 text-[13px] font-medium text-[#1F2922]">
                              <Clock className="h-4 w-4 text-[#B4690E]" />
                              <span>
                                {selectedPlugin.version} · {selectedPlugin.reviewStatus}
                              </span>
                            </div>
                            <p className="mt-1.5 text-[12px] text-[#6C7B70] font-mono">
                              Submitted {selectedPlugin.submittedAt}
                            </p>
                          </div>
                        ) : (
                          <div className="rounded-lg border border-dashed border-[#D7DDD8] p-4 text-[13px] text-[#6C7B70]">
                            Not yet submitted to the Plugin Market. Click <strong>Share</strong> to package and submit for review.
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                ) : activeTab === 'installed' ? (
                  /* INSTALLED TAB */
                  <div>
                    {/* Inline Search + Heading */}
                    <div className="mb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <h2 className="text-[14px] font-semibold text-[#2E3C32]">
                        Installed plugins
                      </h2>
                      <div className="relative w-full sm:w-[260px]">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#7B8A7F]" />
                        <input
                          type="text"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder="Search installed plugins..."
                          className="w-full rounded-lg border border-[#D7DDD8] bg-white py-1.5 pl-8 pr-3 text-[13px] text-[#1F2922] placeholder-[#8A988E] focus:border-[#2C5E44] focus:outline-none"
                        />
                      </div>
                    </div>

                    {/* Plugin List */}
                    <div className="divide-y divide-[#EEF2EF] rounded-xl border border-[#E7ECE8] bg-white">
                      {filteredInstalled.map((plugin) => (
                        <div
                          key={plugin.id}
                          onClick={() => setSelectedPluginId(plugin.id)}
                          className="group flex cursor-pointer items-center justify-between gap-4 px-5 py-4 hover:bg-[#F7FAF8] transition-colors"
                        >
                          <div className="flex items-start gap-3.5 min-w-0">
                            <PluginIcon />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-[14px] font-semibold text-[#1F2922] group-hover:text-[#2C5E44] transition-colors">
                                  {plugin.name}
                                </span>
                                <span className="rounded bg-[#EFF3F0] px-1.5 py-0.5 font-mono text-[11px] text-[#5C6B60]">
                                  v{plugin.version}
                                </span>
                                {plugin.source === 'bundled' && (
                                  <span className="rounded bg-[#EAF2EE] px-1.5 py-0.5 text-[11px] font-medium text-[#2C5E44]">
                                    bundled
                                  </span>
                                )}
                                {plugin.reviewStatus === 'Submitted' && (
                                  <span className="rounded bg-[#FEF3E2] border border-[#F5D6A3] px-1.5 py-0.5 text-[11px] font-medium text-[#B4690E]">
                                    Submitted
                                  </span>
                                )}
                              </div>
                              <p className="mt-0.5 truncate text-[13px] text-[#6C7B70]">
                                {plugin.description}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-3 shrink-0">
                            <button
                              type="button"
                              onClick={(e) => handleOpenShareModal(plugin, e)}
                              className="opacity-0 group-hover:opacity-100 focus:opacity-100 flex items-center gap-1 rounded-md border border-[#D7DDD8] bg-white px-2.5 py-1 text-[12px] font-medium text-[#3F4E43] hover:bg-[#F0F4F1] transition-all"
                              title="Share plugin to market"
                            >
                              <Share2 className="h-3 w-3" />
                              Share
                            </button>
                            <ToggleSwitch
                              checked={plugin.enabled}
                              onChange={() => handleTogglePlugin(plugin.id)}
                              label={`Toggle ${plugin.name}`}
                            />
                          </div>
                        </div>
                      ))}

                      {filteredInstalled.length === 0 && (
                        <div className="py-12 text-center text-[13px] text-[#6C7B70]">
                          No installed plugins match “{searchQuery}”.
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  /* DISCOVER TAB */
                  <div>
                    {/* Search Bar */}
                    <div className="relative mb-4">
                      <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7B8A7F]" />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search plugins in the market..."
                        className="w-full rounded-xl border border-[#D7DDD8] bg-white py-2.5 pl-10 pr-4 text-[13px] text-[#1F2922] placeholder-[#8A988E] focus:border-[#2C5E44] focus:outline-none shadow-xs"
                      />
                    </div>

                    {/* Category Pills matching official DSH Discover */}
                    <div className="mb-6 flex flex-wrap gap-2">
                      {CATEGORIES.map((cat) => {
                        const active = selectedCategory === cat;
                        return (
                          <button
                            key={cat}
                            onClick={() => setSelectedCategory(cat)}
                            className={`rounded-full px-3 py-1 text-[12px] font-medium transition-colors border ${
                              active
                                ? 'border-[#2C5E44] bg-[#2C5E44] text-white'
                                : 'border-[#E2E8E3] bg-white text-[#4E5E53] hover:bg-[#F1F5F2]'
                            }`}
                          >
                            {cat}
                          </button>
                        );
                      })}
                    </div>

                    {/* Discover Results List */}
                    <div className="divide-y divide-[#EEF2EF] rounded-xl border border-[#E7ECE8] bg-white">
                      {filteredDiscover.map((plugin) => {
                        const isInstalled = installedPlugins.some((p) => p.id === plugin.id);
                        return (
                          <div
                            key={plugin.id}
                            className="flex items-start justify-between gap-4 px-5 py-4 hover:bg-[#F7FAF8] transition-colors"
                          >
                            <div className="flex items-start gap-3.5 min-w-0">
                              <PluginIcon />
                              <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                  <span className="text-[14px] font-semibold text-[#1F2922]">
                                    {plugin.name}
                                  </span>
                                  <span className="rounded bg-[#F2F5F3] px-1.5 py-0.5 text-[11px] text-[#5C6B60]">
                                    {plugin.category}
                                  </span>
                                </div>
                                <p className="mt-0.5 text-[13px] text-[#6C7B70] line-clamp-1">
                                  {plugin.description}
                                </p>
                                <div className="mt-1 text-[11px] text-[#8A988E]">
                                  {plugin.version} · {plugin.date}
                                </div>
                              </div>
                            </div>

                            <button
                              onClick={() => handleInstallFromDiscover(plugin)}
                              disabled={isInstalled}
                              className={`shrink-0 rounded-lg px-3.5 py-1.5 text-[12px] font-medium transition-colors border ${
                                isInstalled
                                  ? 'border-[#DCE5DD] bg-[#EFF3F0] text-[#5C6B60] cursor-default'
                                  : 'border-[#D7DDD8] bg-white text-[#1F2922] hover:bg-[#2C5E44] hover:border-[#2C5E44] hover:text-white'
                              }`}
                            >
                              {isInstalled ? 'Installed' : 'Install'}
                            </button>
                          </div>
                        );
                      })}

                      {filteredDiscover.length === 0 && (
                        <div className="py-12 text-center text-[13px] text-[#6C7B70]">
                          No installable plugins match your filter.
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </main>

      {/* SHARE PLUGIN MODAL (replaces old nested dialog with clean workspace modal) */}
      {shareModalPlugin && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#18241C]/35 backdrop-blur-[1px] p-4"
          onClick={() => setShareModalPlugin(null)}
        >
          <div
            className="w-full max-w-[520px] rounded-xl border border-[#DCE3DD] bg-white shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-[#EEF2EF] px-5 py-4">
              <h3 className="text-[15px] font-semibold text-[#1F2922]">Share plugin</h3>
              <button
                onClick={() => setShareModalPlugin(null)}
                className="rounded-md p-1 text-[#6C7B70] hover:bg-[#F1F5F2]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="px-5 py-4 space-y-4">
              <div className="text-[12px] text-[#4E5E53] space-y-1">
                <div className="flex items-center gap-1.5 font-medium text-[#1F2922]">
                  <Package className="h-3.5 w-3.5 text-[#2C5E44]" />
                  <span>
                    {shareModalPlugin.packageName}@{shareModalPlugin.version} ·{' '}
                    {shareModalPlugin.shareMeta?.filesCount || 12} files ·{' '}
                    {shareModalPlugin.shareMeta?.size || '148204 bytes'}
                  </span>
                </div>
                <div className="font-mono text-[11px] text-[#7B8A7F]">
                  {shareModalPlugin.shareMeta?.sha || 'SHA-512 a7c91e04b88d21f0...'}
                </div>
              </div>

              {/* Files List */}
              <div>
                <label className="mb-1.5 block text-[12px] font-semibold text-[#2E3C32]">
                  Files that will be packaged
                </label>
                <div className="max-h-[150px] overflow-y-auto rounded-lg border border-[#E2E8E3] bg-[#FAFBF9] p-3 font-mono text-[11.5px] leading-relaxed text-[#4E5E53]">
                  {(
                    shareModalPlugin.shareMeta?.files || [
                      'CHANGELOG.md',
                      'LICENSE',
                      'README.md',
                      'package.json',
                      'dist/index.js',
                    ]
                  ).map((file) => (
                    <div key={file} className="flex items-center gap-2">
                      <FileText className="h-3 w-3 text-[#8A988E]" />
                      <span>{file}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Category Select */}
              <div>
                <label className="mb-1.5 block text-[12px] font-semibold text-[#2E3C32]">
                  Category
                </label>
                <select
                  value={shareCategory}
                  onChange={(e) => setShareCategory(e.target.value)}
                  className="w-full rounded-lg border border-[#D7DDD8] bg-white px-3 py-2 text-[13px] text-[#1F2922] focus:border-[#2C5E44] focus:outline-none"
                >
                  <option value="other">other</option>
                  {CATEGORIES.filter((c) => c !== 'All').map((c) => (
                    <option key={c} value={c.toLowerCase()}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              {/* Release Notes */}
              <div>
                <label className="mb-1.5 block text-[12px] font-semibold text-[#2E3C32]">
                  Release notes
                </label>
                <textarea
                  rows={3}
                  value={shareNotes}
                  onChange={(e) => setShareNotes(e.target.value)}
                  placeholder="Describe what changed or why this plugin is useful..."
                  className="w-full rounded-lg border border-[#D7DDD8] bg-white px-3 py-2 text-[13px] text-[#1F2922] placeholder-[#8A988E] focus:border-[#2C5E44] focus:outline-none"
                />
              </div>
            </div>

            {/* Modal Footer */}
            <div className="flex items-center justify-end gap-2.5 border-t border-[#EEF2EF] bg-[#FAFBF9] px-5 py-3.5">
              <button
                onClick={() => setShareModalPlugin(null)}
                className="rounded-lg border border-[#D7DDD8] bg-white px-3.5 py-1.5 text-[13px] font-medium text-[#3F4E43] hover:bg-[#F1F5F2]"
              >
                Close
              </button>
              <button
                onClick={handleSubmitShare}
                className="rounded-lg bg-[#2C5E44] px-4 py-1.5 text-[13px] font-medium text-white hover:bg-[#234C37] transition-colors"
              >
                Upload and submit for review
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Subtle Toast Notification */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-lg bg-[#1F2922] px-4 py-2.5 text-[13px] font-medium text-white shadow-lg">
          <CheckCircle2 className="h-4 w-4 text-[#6FCF97]" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}