import React, { useState, useMemo } from 'react';
import {
  Search,
  Package,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Copy,
  Check,
  ArrowLeft,
  Info,
  FileCode,
  FolderArchive,
  Upload,
  X,
  Plus,
  RefreshCw,
  Globe,
  Cpu,
  LayoutGrid,
  Settings,
  Layers,
  GitBranch,
  Boxes,
  Compass,
  Folder,
  MessageSquarePlus,
  Clock,
  RotateCcw,
  ExternalLink,
  Ban,
} from 'lucide-react';

// --- Mock Data matching the screenshots ---
const MOCK_SUBMISSIONS = [
  {
    id: 'dsh-pre-push-checks',
    name: 'dsh-pre-push-checks',
    displayName: 'dsh-pre-push-checks',
    type: 'skill',
    category: 'Tools',
    license: 'MIT',
    description:
      'Use before pushing, force-pushing, marking ready for review, or claiming checks pass on a deepseek-harness branch, and immediately after gh stack sync publishes rewritten branches.',
    latestVersion: '0.1.0',
    status: 'under_review', // 'submitted' | 'under_review' | 'approved' | 'rejected' | 'withdrawn'
    submittedAt: 'Dec 24, 2026 · 03:46 PM',
    versions: [
      {
        version: '0.1.0',
        status: 'under_review',
        date: 'Dec 24, 2026 · 03:46 PM',
        notes: 'Initial submission for DSH community review.',
        history: [
          { event: 'Submitted', time: '03:46 PM', note: 'Auto-packaged ZIP uploaded (142 KB)' },
          { event: 'Under review', time: '03:48 PM', note: 'Assigned to marketplace reviewer queue' },
        ],
      },
    ],
  },
  {
    id: 'cordis-styling-nitpicking',
    name: 'cordis-styling-nitpicking',
    displayName: 'cordis-styling-nitpicking',
    type: 'skill',
    category: 'Tools',
    license: 'MIT',
    description:
      'Use during code review of DeepSeek Harness Cordis plugins and helpers reachable from their entrypoints, including pull requests, and during focused lifecycle audits.',
    latestVersion: '0.1.1',
    status: 'withdrawn',
    submittedAt: 'Dec 24, 2026 · 03:32 PM',
    versions: [
      {
        version: '0.1.1',
        status: 'withdrawn',
        date: 'Dec 24, 2026 · 03:32 PM',
        notes: 'Fixed typo in description ("ent2222points").',
        history: [
          { event: 'Submitted', time: '03:32 PM', note: 'Uploaded v0.1.1' },
          { event: 'Withdrawn', time: '03:35 PM', note: 'Withdrawn by author to fix README typo' },
        ],
      },
      {
        version: '0.1.0',
        status: 'withdrawn',
        date: 'Dec 24, 2026 · 03:30 PM',
        notes: 'Initial submission.',
        history: [
          { event: 'Submitted', time: '03:30 PM', note: 'Uploaded v0.1.0' },
          { event: 'Withdrawn', time: '03:31 PM', note: 'Superseded by v0.1.1' },
        ],
      },
    ],
  },
  {
    id: 'dsh-archive-agent-notes',
    name: 'dsh-archive-agent-notes',
    displayName: 'Agent Notes Archiver',
    type: 'skill',
    category: 'Tools',
    license: 'MIT',
    description:
      'Use when adding, auditing, pruning, archiving, restoring, or reviewing Agent Notes in deepseek-harness; checks every new note for superseded active records.',
    latestVersion: '0.1.0',
    status: 'approved',
    submittedAt: 'Dec 24, 2026 · 02:40 PM',
    versions: [
      {
        version: '0.1.0',
        status: 'approved',
        date: 'Dec 24, 2026 · 02:40 PM',
        notes: 'Initial public release.',
        history: [
          { event: 'Submitted', time: '02:40 PM', note: 'Uploaded v0.1.0' },
          { event: 'Approved', time: '02:55 PM', note: 'Published to huaqiu-market' },
        ],
      },
    ],
  },
  {
    id: 'dsh-pcb-export-helper',
    name: 'dsh-pcb-export-helper',
    displayName: 'PCB Export Helper',
    type: 'plugin',
    category: 'Hardware',
    license: 'Apache-2.0',
    description:
      'Batch-export Gerber, BOM, and Pick-and-Place files directly from your active DSH hardware workspace.',
    latestVersion: '1.2.0',
    status: 'rejected',
    submittedAt: 'Dec 23, 2026 · 06:15 PM',
    versions: [
      {
        version: '1.2.0',
        status: 'rejected',
        date: 'Dec 23, 2026 · 06:15 PM',
        notes: 'Added IPC-2581 export support.',
        history: [
          { event: 'Submitted', time: '06:15 PM', note: 'Uploaded v1.2.0' },
          { event: 'Rejected', time: '07:02 PM', note: 'Missing LICENSE file at package root' },
        ],
      },
    ],
  },
];

const STATUS_META = {
  submitted: {
    labelEn: 'Submitted',
    labelZh: '已提交',
    pillClass: 'bg-[#EEF3FA] text-[#2F5B94] border-[#D2DFEF]',
    dotClass: 'bg-[#467AC2]',
  },
  under_review: {
    labelEn: 'Under review',
    labelZh: '审核中',
    pillClass: 'bg-[#FDF6E7] text-[#9A6312] border-[#F2DFB6]',
    dotClass: 'bg-[#D69222]',
  },
  approved: {
    labelEn: 'Approved',
    labelZh: '已通过',
    pillClass: 'bg-[#E9F5EE] text-[#256945] border-[#C9E6D4]',
    dotClass: 'bg-[#2E8555]',
  },
  rejected: {
    labelEn: 'Rejected',
    labelZh: '未通过',
    pillClass: 'bg-[#FCEEEE] text-[#9C2E2E] border-[#F0CDCD]',
    dotClass: 'bg-[#CF4444]',
  },
  withdrawn: {
    labelEn: 'Withdrawn',
    labelZh: '已撤回',
    pillClass: 'bg-[#F2F4F3] text-[#5B6B62] border-[#DCE2DF]',
    dotClass: 'bg-[#86968D]',
  },
};

const MOCK_EXTENSIONS = [
  {
    id: 'dsh-plugin-whale-pet',
    name: 'dsh-plugin-whale-pet',
    displayName: 'Whale Pet',
    version: '0.2.9',
    type: 'plugin',
    source: 'marketplace',
    description: 'Your little whale buddy for work, wins, and well-earned naps.',
    longDescription: 'A cozy desktop companion that reacts to your build status, commit streaks, and session milestones.',
    category: 'Fun & Companions',
    license: 'MIT',
    releaseNotes: 'Added sleep animation and quiet mode.',
    repoUrl: 'https://github.com/example/dsh-plugin-whale-pet',
    fileCount: 9,
    size: '412 KB',
    sha512: '9a4f1b2c8d3e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a',
    files: [
      'huaqiu-market.json',
      'LICENSE',
      'README.md',
      'package.json',
      'assets/whale-idle.svg',
      'assets/whale-sleep.svg',
      'src/index.js',
      'src/pet-state.js',
      'screenshots.json',
    ],
    checks: [
      { label: 'package.json valid', labelZh: 'package.json 校验通过', status: 'ok' },
      { label: 'README.md included', labelZh: '包含 README.md', status: 'ok' },
      { label: 'No screenshots found (optional)', labelZh: '未检测到截图（可选）', status: 'warn' },
    ],
  },
  {
    id: 'dsh-skill-market',
    name: 'dsh-skill-market',
    displayName: 'dsh-skill-market',
    version: '1.0.1',
    type: 'plugin',
    source: 'local',
    description: 'dsh 技能市场：聚合 SkillHub + ClawHub 双源搜索技能，站内 README 预览，一键安装/卸载，聊天栏技能选择。',
    longDescription: 'Unified dual-source marketplace skill browser with inline README preview, one-click install/uninstall, and chat bar quick picker.',
    category: 'Tools',
    license: 'MIT',
    releaseNotes: '发布 1.0.1',
    repoUrl: '',
    fileCount: 12,
    size: '851 KB',
    sha512: 'b6e7681ea0ade82e5062c41f70a1b8e9aaa6046e8e49b12093f4d8e7c6a5b4',
    files: [
      'huaqiu-market.json',
      'LICENSE',
      'README.en.md',
      'README.md',
      'cordis.patch.yml',
      'docs/screenshots/detail.png',
      'docs/screenshots/market.png',
      'docs/screenshots/picker.png',
      'package.json',
      'screenshots.json',
    ],
    checks: [
      { label: 'package.json valid', labelZh: 'package.json 校验通过', status: 'ok' },
      { label: 'README.md included', labelZh: '包含 README.md', status: 'ok' },
      { label: '3 screenshots detected', labelZh: '已包含 3 张预览截图', status: 'ok' },
    ],
  },
  {
    id: 'find-skills',
    name: 'find-skills',
    displayName: 'Find Skills',
    version: '0.1.0',
    type: 'skill',
    source: 'marketplace',
    description: 'Helps users discover and install agent skills when they ask questions like "how do I do X" or "find a skill for X".',
    longDescription: 'Intelligent skill discovery agent that matches natural language requests against the Huaqiu Market index.',
    category: 'Productivity',
    license: 'Apache-2.0',
    releaseNotes: 'Initial release 0.1.0',
    repoUrl: 'https://github.com/example/find-skills',
    fileCount: 6,
    size: '128 KB',
    sha512: '4c2d1e0f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b9c8d7e6f5a4b3c',
    files: ['huaqiu-market.json', 'LICENSE', 'README.md', 'package.json', 'skill.md', 'index.js'],
    checks: [
      { label: 'package.json valid', labelZh: 'package.json 校验通过', status: 'ok' },
      { label: 'README.md included', labelZh: '包含 README.md', status: 'ok' },
      { label: 'No screenshots found (optional)', labelZh: '未检测到截图（可选）', status: 'warn' },
    ],
  },
  {
    id: 'minimax-h3-ai-video',
    name: 'minimax-h3-ai-video',
    displayName: 'MiniMax H3 AI Video',
    version: '0.1.0',
    type: 'skill',
    source: 'marketplace',
    description: '用 MiniMax H3 这款 AI 视频生成模型创作高质感 2K AI 视频，支持文生视频与静态图片动画化。',
    longDescription: 'Connect your DSH workflows directly to MiniMax H3 for generating 2K videos from text prompts or reference images.',
    category: 'AI & Media',
    license: 'MIT',
    releaseNotes: 'v0.1.0 preview',
    repoUrl: '',
    fileCount: 7,
    size: '215 KB',
    sha512: '7f8e9d0c1b2a3f4e5d6c7b8a9f0e1d2c3b4a5f6e7d8c9b0a1f2e3d4c5b6a7f',
    files: ['huaqiu-market.json', 'LICENSE', 'README.md', 'package.json', 'src/client.ts', 'src/index.ts', 'docs/guide.md'],
    checks: [
      { label: 'package.json valid', labelZh: 'package.json 校验通过', status: 'ok' },
      { label: 'README.md included', labelZh: '包含 README.md', status: 'ok' },
      { label: 'No screenshots found (optional)', labelZh: '未检测到截图（可选）', status: 'warn' },
    ],
  },
  {
    id: 'tencent-docs',
    name: 'tencent-docs',
    displayName: 'Tencent Docs',
    version: '1.0.43',
    type: 'skill',
    source: 'marketplace',
    description: '腾讯文档（docs.qq.com）在线文档平台，支持创建、编辑、管理文档与表格的 Skill。',
    longDescription: 'Read, create, and update Tencent Docs spreadsheets and documents seamlessly from DSH agent sessions.',
    category: 'Collaboration',
    license: 'MIT',
    releaseNotes: 'Fixed table cell formatting edge case.',
    repoUrl: 'https://github.com/example/tencent-docs-skill',
    fileCount: 8,
    size: '304 KB',
    sha512: '1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a',
    files: ['huaqiu-market.json', 'LICENSE', 'README.md', 'package.json', 'src/api.js', 'src/auth.js', 'src/docs.js', 'src/sheets.js'],
    checks: [
      { label: 'package.json valid', labelZh: 'package.json 校验通过', status: 'ok' },
      { label: 'README.md included', labelZh: '包含 README.md', status: 'ok' },
      { label: 'No screenshots found (optional)', labelZh: '未检测到截图（可选）', status: 'warn' },
    ],
  },
];

const BUILTIN_EXCLUDED = [
  { id: 'hardware-design-brief', type: 'skill', reasonEn: 'Built-in to DSH and cannot be shared', reasonZh: 'DSH 内置项，暂不支持分享' },
  { id: 'hardware-workspace', type: 'skill', reasonEn: 'Built-in to DSH and cannot be shared', reasonZh: 'DSH 内置项，暂不支持分享' },
  { id: 'hqpcb-lite-cli', type: 'skill', reasonEn: 'Built-in to DSH and cannot be shared', reasonZh: 'DSH 内置项，暂不支持分享' },
];

const COPY = {
  en: {
    brandSub: 'Hardware Workspace',
    newSession: 'New Session',
    marketTitle: 'Plugin Market',
    marketSub: 'Discover plugins and skills for DSH Desktop',
    addPlugin: 'Add plugin',
    checkUpdates: 'Check updates',
    tabs: { discover: 'Discover', installed: 'Installed (45)', publish: 'Publish', submissions: 'My Submissions' },
    step1: 'Select extension',
    step2: 'Details & submit',
    selectTitle: 'Select a local plugin or skill',
    selectSub: 'Choose an eligible extension installed on your machine to package and publish.',
    searchPlaceholder: 'Search local plugins or skills...',
    all: 'All',
    plugins: 'Plugins',
    skills: 'Skills',
    eligible: 'Eligible',
    excludedLink: 'built-in items excluded',
    change: 'Change',
    readOnlyNote: 'Version comes from package.json',
    displayName: 'Display Name',
    category: 'Category',
    shortDesc: 'Short Description',
    license: 'License',
    releaseNotes: 'Release Notes',
    moreDetails: 'More details (long description, repository URL)',
    longDesc: 'Long Description (optional)',
    repoUrl: 'Repository URL (optional)',
    packagePreview: 'Package Summary',
    packageSub: 'huaqiu-market.json is injected at the ZIP root automatically.',
    filesLabel: 'Files',
    sizeLabel: 'Size',
    preflight: 'Pre-flight check',
    inspectAdvanced: 'Inspect manifest & checksum',
    copy: 'Copy',
    copied: 'Copied',
    submitBtn: 'Package & Submit for Review',
    submittedTitle: 'Submitted for review!',
    submittedSub: 'Your extension package has been uploaded and is now pending review in My Submissions.',
    submitAnother: 'Publish another',
    excludedModalTitle: 'Built-in items excluded',
    excludedModalSub: 'These items are bundled with DSH Desktop and cannot be published to the community market.',
    close: 'Close',
  },
  zh: {
    brandSub: '硬件工作台',
    newSession: '新会话',
    marketTitle: '插件市场',
    marketSub: '发现适用于 DSH Desktop 的插件与技能',
    addPlugin: '添加插件',
    checkUpdates: '检查更新',
    tabs: { discover: '发现', installed: '已安装 (45)', publish: '发布', submissions: '我的提交' },
    step1: '选择本地项',
    step2: '填写信息并提交',
    selectTitle: '选择本地插件或技能',
    selectSub: '选择一个已安装在本地的扩展项，自动打包并发布到社区市场。',
    searchPlaceholder: '搜索本地插件或技能...',
    all: '全部',
    plugins: '插件',
    skills: '技能',
    eligible: '可发布',
    excludedLink: '个内置项已排除',
    change: '切换',
    readOnlyNote: '版本号读取自 package.json',
    displayName: '显示名称',
    category: '分类',
    shortDesc: '简短描述',
    license: '许可证',
    releaseNotes: '版本说明',
    moreDetails: '更多可选信息（详细描述、仓库地址）',
    longDesc: '详细描述（可选）',
    repoUrl: '仓库地址（可选）',
    packagePreview: '打包预览',
    packageSub: '打包时会自动在 ZIP 根目录注入 huaqiu-market.json。',
    filesLabel: '文件数',
    sizeLabel: '总大小',
    preflight: '发布前检查',
    inspectAdvanced: '查看清单与校验码',
    copy: '复制',
    copied: '已复制',
    submitBtn: '打包并提交审核',
    submittedTitle: '已提交审核！',
    submittedSub: '扩展包已上传成功，您可以在「我的提交」中查看审核进度。',
    submitAnother: '继续发布其他',
    excludedModalTitle: '已排除的内置项',
    excludedModalSub: '以下项目由 DSH Desktop 内置提供，暂不支持由用户发布。',
    close: '关闭',
  },
};

export default function App() {
  const [lang, setLang] = useState('en');
  const [activeTab, setActiveTab] = useState('submissions'); // 'publish' | 'submissions'
  const [step, setStep] = useState(1); // 1 = Select, 2 = Details & Submit
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('all'); // 'all' | 'plugin' | 'skill'
  const [selectedId, setSelectedId] = useState('dsh-skill-market');
  const [showMoreDetails, setShowMoreDetails] = useState(false);
  const [showAdvancedInspect, setShowAdvancedInspect] = useState(false);
  const [showExcludedModal, setShowExcludedModal] = useState(false);
  const [copiedSha, setCopiedSha] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  // My Submissions state
  const [subSearch, setSubSearch] = useState('');
  const [subTypeFilter, setSubTypeFilter] = useState('all');
  const [subStatusFilter, setSubStatusFilter] = useState('all');
  const [expandedSubId, setExpandedSubId] = useState('cordis-styling-nitpicking');

  // Editable form state keyed by current selection
  const [formState, setFormState] = useState(() => {
    const initial = {};
    MOCK_EXTENSIONS.forEach((ext) => {
      initial[ext.id] = {
        displayName: ext.displayName,
        category: ext.category,
        description: ext.description,
        license: ext.license,
        releaseNotes: ext.releaseNotes,
        longDescription: ext.longDescription,
        repoUrl: ext.repoUrl,
      };
    });
    return initial;
  });

  const t = COPY[lang];

  const selectedExt = useMemo(
    () => MOCK_EXTENSIONS.find((e) => e.id === selectedId) || MOCK_EXTENSIONS[0],
    [selectedId]
  );

  const currentForm = formState[selectedExt.id];

  const updateFormField = (field, value) => {
    setFormState((prev) => ({
      ...prev,
      [selectedExt.id]: { ...prev[selectedExt.id], [field]: value },
    }));
  };

  const filteredExtensions = useMemo(() => {
    return MOCK_EXTENSIONS.filter((ext) => {
      const matchesType = typeFilter === 'all' || ext.type === typeFilter;
      const q = search.trim().toLowerCase();
      const matchesSearch =
        !q ||
        ext.name.toLowerCase().includes(q) ||
        ext.description.toLowerCase().includes(q);
      return matchesType && matchesSearch;
    });
  }, [search, typeFilter]);

  const submissionCounts = useMemo(() => {
    const counts = { all: MOCK_SUBMISSIONS.length, under_review: 0, approved: 0, rejected: 0, withdrawn: 0 };
    MOCK_SUBMISSIONS.forEach((s) => {
      if (counts[s.status] !== undefined) counts[s.status] += 1;
    });
    return counts;
  }, []);

  const filteredSubmissions = useMemo(() => {
    return MOCK_SUBMISSIONS.filter((s) => {
      const matchesType = subTypeFilter === 'all' || s.type === subTypeFilter;
      const matchesStatus = subStatusFilter === 'all' || s.status === subStatusFilter;
      const q = subSearch.trim().toLowerCase();
      const matchesSearch =
        !q ||
        s.name.toLowerCase().includes(q) ||
        s.displayName.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q);
      return matchesType && matchesStatus && matchesSearch;
    });
  }, [subSearch, subTypeFilter, subStatusFilter]);

  const handleSelectExtension = (id) => {
    setSelectedId(id);
    setSubmitted(false);
    setStep(2);
  };

  const handleCopySha = async () => {
    try {
      await navigator.clipboard.writeText(selectedExt.sha512);
    } catch {
      // Fallback safely if clipboard API is blocked
    }
    setCopiedSha(true);
    setTimeout(() => setCopiedSha(false), 1800);
  };

  const manifestJson = JSON.stringify(
    {
      schemaVersion: 1,
      type: selectedExt.type,
      name: selectedExt.name,
      version: selectedExt.version,
      category: currentForm.category,
      license: currentForm.license,
    },
    null,
    2
  );

  return (
    <div className="min-h-screen w-full flex bg-[#F4F6F4] text-[#1D2B24] font-sans antialiased">
      {/* Left Sidebar (matching DSH Desktop aesthetic, deduplicated!) */}
      <aside className="hidden md:flex w-60 shrink-0 flex-col bg-[#E5ECE6] border-r border-[#D2DDD4] p-3">
        <div className="flex items-center justify-between px-2 py-2 mb-3">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-[15px] tracking-tight text-[#1E3127]">华秋智联</span>
            <span className="text-[11px] text-[#5B7064]">{t.brandSub}</span>
          </div>
          <Layers className="w-4 h-4 text-[#5B7064]" />
        </div>

        <button className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-lg bg-[#D6E3D8] hover:bg-[#CBDACC] text-[#223B2E] text-sm font-medium transition mb-4 border border-[#C3D3C6]">
          <MessageSquarePlus className="w-4 h-4" />
          {t.newSession}
        </button>

        <nav className="space-y-1 text-sm">
          {[
            { icon: Cpu, label: lang === 'en' ? 'Footprint Gen' : '封装生成' },
            { icon: GitBranch, label: lang === 'en' ? 'Symbol Gen' : '符号生成' },
            { icon: LayoutGrid, label: lang === 'en' ? 'Schematic Gen' : '原理图生成' },
            { icon: Package, label: t.marketTitle, active: true },
          ].map((item) => (
            <div
              key={item.label}
              className={`flex items-center gap-2.5 px-3 py-2 rounded-lg cursor-pointer transition ${
                item.active
                  ? 'bg-[#D9E5DB] text-[#1E3A2C] font-medium border border-[#C4D6C7]'
                  : 'text-[#42584C] hover:bg-[#DCE6DE]'
              }`}
            >
              <item.icon className="w-4 h-4 opacity-80" />
              <span>{item.label}</span>
            </div>
          ))}
        </nav>

        <div className="mt-6 px-3">
          <div className="text-[11px] font-medium uppercase tracking-wider text-[#667B6F] mb-2">
            {lang === 'en' ? 'Workspaces' : '工作区'}
          </div>
          <div className="space-y-1 text-sm text-[#42584C]">
            <div className="flex items-center gap-2 py-1.5">
              <Folder className="w-4 h-4 text-[#5D7567]" />
              <span>pcb_projects</span>
            </div>
            <div className="flex items-center gap-2 py-1.5">
              <Folder className="w-4 h-4 text-[#5D7567]" />
              <span>{lang === 'en' ? 'Default workspace' : '默认工作区'}</span>
            </div>
          </div>
        </div>

        <div className="mt-auto pt-4 border-t border-[#CFDCD1] px-2 flex items-center justify-between text-sm text-[#42584C]">
          <div className="flex items-center gap-2">
            <Settings className="w-4 h-4" />
            <span>{lang === 'en' ? 'Settings' : '设置'}</span>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="flex-1 flex flex-col min-w-0">
        {/* Top Header */}
        <header className="bg-white/90 backdrop-blur border-b border-[#DCE5DE] px-4 sm:px-6 py-4">
          <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#E7F0EA] text-[#2F6348] flex items-center justify-center border border-[#CFE0D4]">
                <Boxes className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h1 className="text-lg font-semibold text-[#1B2B23]">{t.marketTitle}</h1>
                  <span className="px-2 py-0.5 text-[11px] font-medium rounded-full bg-[#E6EFE9] text-[#2E5D45] border border-[#CFE0D4]">
                    huaqiu-market
                  </span>
                </div>
                <p className="text-xs text-[#5E7367]">{t.marketSub}</p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {/* Language Switcher for demo */}
              <button
                onClick={() => setLang(lang === 'en' ? 'zh' : 'en')}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#D4E0D6] bg-white hover:bg-[#F3F7F4] text-xs font-medium text-[#364F41] transition"
                title="Switch Language"
              >
                <Globe className="w-3.5 h-3.5" />
                {lang === 'en' ? '中文' : 'EN'}
              </button>
              {/* Redundant "Submit artifact" button removed on the Publish tab */}
              <button className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#D4E0D6] bg-white hover:bg-[#F3F7F4] text-xs font-medium text-[#2A4235] transition">
                <Plus className="w-3.5 h-3.5" />
                {t.addPlugin}
              </button>
            </div>
          </div>

          {/* Sub-navigation Tabs */}
          <div className="max-w-6xl mx-auto mt-4 flex items-center justify-between border-t border-[#EDF2EE] pt-2">
            <div className="flex items-center gap-1 sm:gap-5 overflow-x-auto text-sm">
              {[
                { key: 'discover', label: t.tabs.discover, clickable: false },
                { key: 'installed', label: t.tabs.installed, clickable: false },
                { key: 'publish', label: t.tabs.publish, clickable: true },
                { key: 'submissions', label: t.tabs.submissions, clickable: true },
              ].map((tab) => {
                const isActive = activeTab === tab.key;
                return (
                  <button
                    key={tab.key}
                    onClick={() => tab.clickable && setActiveTab(tab.key)}
                    className={`pb-2 px-1 whitespace-nowrap border-b-2 transition font-medium ${
                      isActive
                        ? 'border-[#2E6247] text-[#1E3B2B]'
                        : 'border-transparent text-[#607569] hover:text-[#23392D]'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
            <button className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[#DCE5DE] text-xs text-[#4C6256] hover:bg-[#F4F7F5] transition">
              <RefreshCw className="w-3.5 h-3.5" />
              {t.checkUpdates}
            </button>
          </div>
        </header>

        {/* Scrollable Workspace */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-6">
          <div className="max-w-6xl mx-auto">
            {activeTab === 'publish' ? (
              <>
            {/* Stepper Header */}
            <div className="flex items-center gap-3 mb-6">
              <button
                onClick={() => {
                  setStep(1);
                  setSubmitted(false);
                }}
                className={`flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-medium transition ${
                  step === 1
                    ? 'bg-[#2E6247] text-white shadow-sm'
                    : 'bg-[#E5EEE7] text-[#2F5A43] hover:bg-[#D7E6DA]'
                }`}
              >
                <span className="w-4 h-4 rounded-full bg-white/20 flex items-center justify-center text-[10px]">
                  {step > 1 ? <Check className="w-3 h-3" /> : '1'}
                </span>
                {t.step1}
              </button>
              <div className="w-8 h-px bg-[#C9D8CC]" />
              <div
                className={`flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-medium transition ${
                  step === 2
                    ? 'bg-[#2E6247] text-white shadow-sm'
                    : 'bg-white text-[#6C8074] border border-[#DCE5DE]'
                }`}
              >
                <span className="w-4 h-4 rounded-full bg-current/15 flex items-center justify-center text-[10px]">
                  2
                </span>
                {t.step2}
              </div>
            </div>

            {/* ================= STEP 1: SELECT EXTENSION ================= */}
            {step === 1 && (
              <div className="max-w-3xl bg-white rounded-2xl border border-[#DCE5DE] shadow-sm p-5 sm:p-6">
                <div className="mb-4">
                  <h2 className="text-base font-semibold text-[#1C2D24]">{t.selectTitle}</h2>
                  <p className="text-xs text-[#607569] mt-0.5">{t.selectSub}</p>
                </div>

                {/* Search + Filter */}
                <div className="flex flex-col sm:flex-row gap-2.5 mb-4">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-[#7A8F82] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder={t.searchPlaceholder}
                      className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-[#D4E0D6] bg-[#FAFBF9] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6247]/20 focus:border-[#2E6247] transition"
                    />
                  </div>
                  <div className="inline-flex rounded-lg border border-[#D4E0D6] bg-[#F4F7F5] p-0.5 self-start">
                    {[
                      { key: 'all', label: t.all },
                      { key: 'plugin', label: t.plugins },
                      { key: 'skill', label: t.skills },
                    ].map((f) => (
                      <button
                        key={f.key}
                        onClick={() => setTypeFilter(f.key)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md transition ${
                          typeFilter === f.key
                            ? 'bg-white text-[#1E3B2B] shadow-sm'
                            : 'text-[#5B7064] hover:text-[#21382B]'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Counter & subtle Excluded popover link */}
                <div className="flex items-center justify-between text-xs text-[#62776B] mb-3 px-0.5">
                  <span>
                    {t.eligible} ({filteredExtensions.length})
                  </span>
                  <button
                    onClick={() => setShowExcludedModal(true)}
                    className="inline-flex items-center gap-1 text-[#4E6B5B] hover:text-[#1F4A33] underline decoration-dotted underline-offset-2 transition"
                  >
                    <Info className="w-3.5 h-3.5" />
                    {BUILTIN_EXCLUDED.length} {t.excludedLink}
                  </button>
                </div>

                {/* Selectable Extension Cards */}
                <div className="space-y-2.5">
                  {filteredExtensions.map((ext) => {
                    const isSelected = ext.id === selectedId;
                    return (
                      <button
                        key={ext.id}
                        onClick={() => handleSelectExtension(ext.id)}
                        className={`w-full text-left flex items-start gap-3.5 p-3.5 rounded-xl border transition group ${
                          isSelected
                            ? 'border-[#2E6247] bg-[#F2F7F3] ring-1 ring-[#2E6247]/20'
                            : 'border-[#E1EAE3] bg-white hover:border-[#B9CEC0] hover:bg-[#F9FBF9]'
                        }`}
                      >
                        <div
                          className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border ${
                            ext.type === 'plugin'
                              ? 'bg-[#E9F1FC] border-[#CFE0F5] text-[#2F64B3]'
                              : 'bg-[#E7F4EC] border-[#C9E5D4] text-[#2B6E4A]'
                          }`}
                        >
                          {ext.type === 'plugin' ? (
                            <Package className="w-4 h-4" />
                          ) : (
                            <Sparkles className="w-4 h-4" />
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-semibold text-sm text-[#1D2D25]">
                              {ext.name}
                            </span>
                            <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-[#EDF2EE] text-[#4C6256]">
                              v{ext.version}
                            </span>
                            <span className="text-[11px] px-1.5 py-0.5 rounded bg-[#F3F5F4] text-[#667B6F] border border-[#E2E8E4]">
                              {ext.type}
                            </span>
                          </div>
                          <p className="text-xs text-[#5E7367] mt-1 line-clamp-1">
                            {ext.description}
                          </p>
                        </div>
                        <ChevronRight className="w-4 h-4 text-[#93A69B] group-hover:text-[#2E6247] group-hover:translate-x-0.5 transition self-center shrink-0" />
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* ================= STEP 2: DETAILS & SUBMIT ================= */}
            {step === 2 && !submitted && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                {/* Left Column: Selected Banner + Form */}
                <div className="lg:col-span-7 space-y-4">
                  {/* Compact Selected Extension Banner (replaces read-only Version input) */}
                  <div className="bg-white rounded-2xl border border-[#D3E0D6] shadow-sm p-4 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                          selectedExt.type === 'plugin'
                            ? 'bg-[#E9F1FC] border-[#CFE0F5] text-[#2F64B3]'
                            : 'bg-[#E7F4EC] border-[#C9E5D4] text-[#2B6E4A]'
                        }`}
                      >
                        {selectedExt.type === 'plugin' ? (
                          <Package className="w-5 h-5" />
                        ) : (
                          <Sparkles className="w-5 h-5" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-sm text-[#1B2B23] truncate">
                            {selectedExt.name}
                          </span>
                          <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-[#E7F0EA] text-[#2E5D45] font-medium">
                            v{selectedExt.version}
                          </span>
                          <span className="text-[11px] px-1.5 py-0.5 rounded bg-[#F3F5F4] text-[#5B7064] border border-[#E2E8E4]">
                            {selectedExt.type}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#6B7F73] mt-0.5">
                          {t.readOnlyNote}
                        </p>
                      </div>
                    </div>
                    <button
                      onClick={() => setStep(1)}
                      className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#D4E0D6] text-xs font-medium text-[#2F5340] hover:bg-[#F3F7F4] transition"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      {t.change}
                    </button>
                  </div>

                  {/* Balanced Metadata Form */}
                  <div className="bg-white rounded-2xl border border-[#DCE5DE] shadow-sm p-5 sm:p-6 space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-medium text-[#2E4337] mb-1.5">
                          {t.displayName}
                        </label>
                        <input
                          type="text"
                          value={currentForm.displayName}
                          onChange={(e) => updateFormField('displayName', e.target.value)}
                          className="w-full px-3 py-2 text-sm rounded-lg border border-[#D4E0D6] bg-[#FAFBF9] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6247]/20 focus:border-[#2E6247]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-[#2E4337] mb-1.5">
                          {t.category}
                        </label>
                        <select
                          value={currentForm.category}
                          onChange={(e) => updateFormField('category', e.target.value)}
                          className="w-full px-3 py-2 text-sm rounded-lg border border-[#D4E0D6] bg-[#FAFBF9] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6247]/20 focus:border-[#2E6247]"
                        >
                          <option>Tools</option>
                          <option>Productivity</option>
                          <option>AI & Media</option>
                          <option>Collaboration</option>
                          <option>Hardware</option>
                          <option>Fun & Companions</option>
                        </select>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#2E4337] mb-1.5">
                        {t.shortDesc}
                      </label>
                      <textarea
                        rows={2}
                        value={currentForm.description}
                        onChange={(e) => updateFormField('description', e.target.value)}
                        className="w-full px-3 py-2 text-sm rounded-lg border border-[#D4E0D6] bg-[#FAFBF9] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6247]/20 focus:border-[#2E6247] resize-none"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-medium text-[#2E4337] mb-1.5">
                          {t.license}
                        </label>
                        <select
                          value={currentForm.license}
                          onChange={(e) => updateFormField('license', e.target.value)}
                          className="w-full px-3 py-2 text-sm rounded-lg border border-[#D4E0D6] bg-[#FAFBF9] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6247]/20 focus:border-[#2E6247]"
                        >
                          <option>MIT</option>
                          <option>Apache-2.0</option>
                          <option>BSD-3-Clause</option>
                          <option>GPL-3.0</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-[#2E4337] mb-1.5">
                          {t.releaseNotes}
                        </label>
                        <input
                          type="text"
                          value={currentForm.releaseNotes}
                          onChange={(e) => updateFormField('releaseNotes', e.target.value)}
                          className="w-full px-3 py-2 text-sm rounded-lg border border-[#D4E0D6] bg-[#FAFBF9] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6247]/20 focus:border-[#2E6247]"
                        />
                      </div>
                    </div>

                    {/* Collapsible optional details */}
                    <div className="border border-[#E2EAE4] rounded-xl overflow-hidden">
                      <button
                        type="button"
                        onClick={() => setShowMoreDetails(!showMoreDetails)}
                        className="w-full flex items-center justify-between px-3.5 py-2.5 bg-[#F6F9F6] hover:bg-[#EEF4EF] text-xs font-medium text-[#3C5648] transition"
                      >
                        <span>{t.moreDetails}</span>
                        {showMoreDetails ? (
                          <ChevronDown className="w-4 h-4" />
                        ) : (
                          <ChevronRight className="w-4 h-4" />
                        )}
                      </button>
                      {showMoreDetails && (
                        <div className="p-3.5 space-y-3 bg-white border-t border-[#E2EAE4]">
                          <div>
                            <label className="block text-xs font-medium text-[#2E4337] mb-1">
                              {t.longDesc}
                            </label>
                            <textarea
                              rows={3}
                              value={currentForm.longDescription}
                              onChange={(e) => updateFormField('longDescription', e.target.value)}
                              className="w-full px-3 py-2 text-sm rounded-lg border border-[#D4E0D6] bg-[#FAFBF9] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6247]/20 focus:border-[#2E6247]"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-[#2E4337] mb-1">
                              {t.repoUrl}
                            </label>
                            <input
                              type="url"
                              placeholder="https://github.com/..."
                              value={currentForm.repoUrl}
                              onChange={(e) => updateFormField('repoUrl', e.target.value)}
                              className="w-full px-3 py-2 text-sm rounded-lg border border-[#D4E0D6] bg-[#FAFBF9] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6247]/20 focus:border-[#2E6247]"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Right Column: Sticky Package Summary + Pre-flight Checklist + Submit */}
                <div className="lg:col-span-5 lg:sticky lg:top-6 bg-white rounded-2xl border border-[#DCE5DE] shadow-sm p-5 space-y-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <FolderArchive className="w-4 h-4 text-[#2E6247]" />
                      <h3 className="text-sm font-semibold text-[#1B2B23]">{t.packagePreview}</h3>
                    </div>
                    <p className="text-[11px] text-[#667B6F] mt-1">{t.packageSub}</p>
                  </div>

                  {/* Stats row */}
                  <div className="grid grid-cols-2 gap-3 p-3 rounded-xl bg-[#F6F9F6] border border-[#E3ECE5]">
                    <div>
                      <div className="text-[11px] text-[#667B6F]">{t.filesLabel}</div>
                      <div className="text-sm font-semibold text-[#1C2F25]">
                        {selectedExt.fileCount} files
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-[#667B6F]">{t.sizeLabel}</div>
                      <div className="text-sm font-semibold text-[#1C2F25]">{selectedExt.size}</div>
                    </div>
                  </div>

                  {/* Scannable file list */}
                  <div className="rounded-xl border border-[#E2EAE4] bg-[#FAFBF9] p-3">
                    <div className="text-xs font-semibold text-[#23392D] mb-2 flex items-center gap-1.5">
                      <FileCode className="w-3.5 h-3.5 text-[#587465]" />
                      {selectedExt.name}-{selectedExt.version}.zip
                    </div>
                    <ul className="max-h-36 overflow-y-auto space-y-1 text-[11px] font-mono text-[#4B6155] pr-1">
                      {selectedExt.files.map((file) => (
                        <li
                          key={file}
                          className={
                            file === 'huaqiu-market.json' ? 'font-semibold text-[#265B40]' : ''
                          }
                        >
                          {file}
                        </li>
                      ))}
                    </ul>
                  </div>

                  {/* Pre-flight Checklist */}
                  <div className="space-y-1.5 pt-1">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-[#667B6F]">
                      {t.preflight}
                    </div>
                    {selectedExt.checks.map((check) => (
                      <div
                        key={check.label}
                        className="flex items-center gap-2 text-xs text-[#2B4035]"
                      >
                        {check.status === 'ok' ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-[#2E7D52] shrink-0" />
                        ) : (
                          <AlertTriangle className="w-3.5 h-3.5 text-[#C2841B] shrink-0" />
                        )}
                        <span>{lang === 'en' ? check.label : check.labelZh}</span>
                      </div>
                    ))}
                  </div>

                  {/* Collapsible Advanced Inspector (Manifest JSON + SHA-512) */}
                  <div className="border border-[#E2EAE4] rounded-xl overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setShowAdvancedInspect(!showAdvancedInspect)}
                      className="w-full flex items-center justify-between px-3 py-2 bg-[#F6F9F6] hover:bg-[#EDF3EE] text-[11px] font-medium text-[#4B6255] transition"
                    >
                      <span>{t.inspectAdvanced}</span>
                      {showAdvancedInspect ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )}
                    </button>
                    {showAdvancedInspect && (
                      <div className="p-3 space-y-2.5 bg-white border-t border-[#E2EAE4]">
                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <span className="text-[10px] font-semibold uppercase text-[#667B6F]">
                              SHA-512
                            </span>
                            <button
                              onClick={handleCopySha}
                              className="inline-flex items-center gap-1 text-[10px] font-medium text-[#2E6247] hover:underline"
                            >
                              {copiedSha ? (
                                <>
                                  <Check className="w-3 h-3" /> {t.copied}
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" /> {t.copy}
                                </>
                              )}
                            </button>
                          </div>
                          <div className="text-[10px] font-mono text-[#5B7064] truncate bg-[#F6F8F6] px-2 py-1 rounded">
                            {selectedExt.sha512}
                          </div>
                        </div>
                        <pre className="text-[10px] font-mono bg-[#F6F8F6] text-[#283C31] p-2.5 rounded-lg overflow-x-auto leading-relaxed">
                          {manifestJson}
                        </pre>
                      </div>
                    )}
                  </div>

                  {/* Primary Submit CTA */}
                  <button
                    onClick={() => setSubmitted(true)}
                    className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-[#2E6247] hover:bg-[#25513A] text-white text-sm font-medium shadow-sm transition cursor-pointer"
                  >
                    <Upload className="w-4 h-4" />
                    {t.submitBtn}
                  </button>
                </div>
              </div>
            )}

            {/* ================= SUCCESS STATE ================= */}
            {step === 2 && submitted && (
              <div className="max-w-lg mx-auto bg-white rounded-2xl border border-[#DCE5DE] shadow-sm p-8 text-center">
                <div className="w-12 h-12 rounded-full bg-[#E5F3EA] text-[#2E6247] flex items-center justify-center mx-auto mb-4">
                  <CheckCircle2 className="w-6 h-6" />
                </div>
                <h2 className="text-lg font-semibold text-[#1B2B23]">{t.submittedTitle}</h2>
                <p className="text-sm text-[#5E7367] mt-1.5">{t.submittedSub}</p>
                <div className="mt-5 p-3 rounded-xl bg-[#F6F9F6] border border-[#E2EAE4] text-xs font-mono text-[#385042]">
                  {selectedExt.name}-{selectedExt.version}.zip
                </div>
                <button
                  onClick={() => {
                    setSubmitted(false);
                    setStep(1);
                  }}
                  className="mt-6 inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#2E6247] hover:bg-[#25513A] text-white text-sm font-medium transition"
                >
                  {t.submitAnother}
                </button>
              </div>
            )}
              </>
            ) : (
              /* ================= MY SUBMISSIONS TAB ================= */
              <div className="space-y-4">
                {/* Search + Type Filter Row */}
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-[#7A8F82] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={subSearch}
                      onChange={(e) => setSubSearch(e.target.value)}
                      placeholder={lang === 'en' ? 'Search submissions by name...' : '按名称搜索提交记录...'}
                      className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-[#D4E0D6] bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6247]/20 focus:border-[#2E6247]"
                    />
                  </div>
                  <div className="inline-flex rounded-lg border border-[#D4E0D6] bg-[#EDF2EE] p-0.5 self-start">
                    {[
                      { key: 'all', label: t.all },
                      { key: 'plugin', label: t.plugins },
                      { key: 'skill', label: t.skills },
                    ].map((f) => (
                      <button
                        key={f.key}
                        onClick={() => setSubTypeFilter(f.key)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md transition ${
                          subTypeFilter === f.key
                            ? 'bg-white text-[#1E3B2B] shadow-sm'
                            : 'text-[#5B7064] hover:text-[#21382B]'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* One-click Status Filter Pills with Counts (replaces full-width native select) */}
                <div className="flex items-center gap-2 overflow-x-auto pb-1">
                  {[
                    { key: 'all', labelEn: 'All', labelZh: '全部', count: submissionCounts.all },
                    { key: 'under_review', labelEn: 'Under review', labelZh: '审核中', count: submissionCounts.under_review },
                    { key: 'approved', labelEn: 'Approved', labelZh: '已通过', count: submissionCounts.approved },
                    { key: 'rejected', labelEn: 'Rejected', labelZh: '未通过', count: submissionCounts.rejected },
                    { key: 'withdrawn', labelEn: 'Withdrawn', labelZh: '已撤回', count: submissionCounts.withdrawn },
                  ].map((pill) => {
                    const active = subStatusFilter === pill.key;
                    return (
                      <button
                        key={pill.key}
                        onClick={() => setSubStatusFilter(pill.key)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap border transition ${
                          active
                            ? 'bg-[#2E6247] text-white border-[#2E6247] shadow-sm'
                            : 'bg-white text-[#4A6154] border-[#D8E3DA] hover:bg-[#F3F7F4]'
                        }`}
                      >
                        <span>{lang === 'en' ? pill.labelEn : pill.labelZh}</span>
                        <span
                          className={`px-1.5 py-0.2 rounded-full text-[10px] ${
                            active ? 'bg-white/20 text-white' : 'bg-[#EDF2EE] text-[#5B7064]'
                          }`}
                        >
                          {pill.count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Grouped Submission Cards */}
                <div className="space-y-3">
                  {filteredSubmissions.map((sub) => {
                    const statusInfo = STATUS_META[sub.status];
                    const isExpanded = expandedSubId === sub.id;
                    const showSlug = sub.displayName !== sub.name;

                    return (
                      <div
                        key={sub.id}
                        className="bg-white rounded-2xl border border-[#DCE5DE] shadow-sm overflow-hidden transition hover:border-[#C5D6C9]"
                      >
                        <div className="p-4 sm:p-5">
                          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                            <div className="flex items-start gap-3 min-w-0">
                              <div
                                className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border ${
                                  sub.type === 'plugin'
                                    ? 'bg-[#E9F1FC] border-[#CFE0F5] text-[#2F64B3]'
                                    : 'bg-[#E7F4EC] border-[#C9E5D4] text-[#2B6E4A]'
                                }`}
                              >
                                {sub.type === 'plugin' ? (
                                  <Package className="w-4 h-4" />
                                ) : (
                                  <Sparkles className="w-4 h-4" />
                                )}
                              </div>

                              <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <h3 className="text-sm font-semibold text-[#1B2B23]">
                                    {sub.displayName}
                                  </h3>
                                  <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-[#EDF2EE] text-[#4C6256]">
                                    v{sub.latestVersion}
                                  </span>
                                  {sub.versions.length > 1 && (
                                    <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-[#F1F5F2] text-[#5B7064] border border-[#DCE5DE]">
                                      {sub.versions.length} {lang === 'en' ? 'versions' : '个版本'}
                                    </span>
                                  )}
                                </div>
                                {showSlug && (
                                  <div className="text-[11px] font-mono text-[#6D8175] mt-0.5">
                                    {sub.name}
                                  </div>
                                )}
                              </div>
                            </div>

                            {/* Status Badge + Contextual Quick Action */}
                            <div className="flex items-center gap-2 self-start shrink-0">
                              <span
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border ${statusInfo.pillClass}`}
                              >
                                <span className={`w-1.5 h-1.5 rounded-full ${statusInfo.dotClass}`} />
                                {lang === 'en' ? statusInfo.labelEn : statusInfo.labelZh}
                              </span>

                              {sub.status === 'under_review' && (
                                <button className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#DCE5DE] text-[11px] font-medium text-[#5A6F63] hover:bg-[#F5F8F6] transition">
                                  <Ban className="w-3 h-3" />
                                  {lang === 'en' ? 'Withdraw' : '撤回'}
                                </button>
                              )}
                              {(sub.status === 'withdrawn' || sub.status === 'rejected') && (
                                <button
                                  onClick={() => setActiveTab('publish')}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#EEF5F0] border border-[#CFE0D4] text-[11px] font-medium text-[#24593E] hover:bg-[#E1EEE5] transition"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  {lang === 'en' ? 'Resubmit' : '重新提交'}
                                </button>
                              )}
                              {sub.status === 'approved' && (
                                <button className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#CFE0D4] text-[11px] font-medium text-[#24593E] hover:bg-[#F2F7F3] transition">
                                  <ExternalLink className="w-3 h-3" />
                                  {lang === 'en' ? 'View' : '查看'}
                                </button>
                              )}
                            </div>
                          </div>

                          {/* Clamped single-line description for compact scanning */}
                          <p className="text-xs text-[#5E7367] mt-2.5 line-clamp-1">
                            {sub.description}
                          </p>

                          {/* Footer meta & toggle */}
                          <div className="flex flex-wrap items-center justify-between gap-2 mt-3 pt-3 border-t border-[#F0F4F1] text-[11px] text-[#6B7F73]">
                            <div className="flex items-center gap-2">
                              <Clock className="w-3.5 h-3.5" />
                              <span>{sub.submittedAt}</span>
                              <span>·</span>
                              <span>{sub.category}</span>
                              <span>·</span>
                              <span>{sub.license}</span>
                            </div>

                            <button
                              onClick={() => setExpandedSubId(isExpanded ? null : sub.id)}
                              className="inline-flex items-center gap-1 font-medium text-[#2E5E44] hover:text-[#1D402D] transition"
                            >
                              {isExpanded ? (
                                <ChevronDown className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5" />
                              )}
                              {lang === 'en' ? 'Details & review history' : '详情与审核记录'}
                            </button>
                          </div>
                        </div>

                        {/* Expandable Grouped Version & Review Timeline */}
                        {isExpanded && (
                          <div className="bg-[#F8FAF8] border-t border-[#E6EEE8] px-4 sm:px-5 py-4 space-y-4">
                            {sub.versions.map((ver) => {
                              const vStatus = STATUS_META[ver.status];
                              return (
                                <div key={ver.version} className="space-y-2">
                                  <div className="flex items-center justify-between flex-wrap gap-2">
                                    <div className="flex items-center gap-2">
                                      <span className="text-xs font-mono font-semibold text-[#1D2F25]">
                                        v{ver.version}
                                      </span>
                                      <span
                                        className={`text-[10px] px-2 py-0.5 rounded-full border font-medium ${vStatus.pillClass}`}
                                      >
                                        {lang === 'en' ? vStatus.labelEn : vStatus.labelZh}
                                      </span>
                                      <span className="text-[11px] text-[#6D8175]">{ver.date}</span>
                                    </div>
                                    <span className="text-[11px] text-[#586E61] italic">
                                      “{ver.notes}”
                                    </span>
                                  </div>
                                  <div className="ml-2 pl-3 border-l-2 border-[#D4E2D8] space-y-1.5">
                                    {ver.history.map((h, i) => (
                                      <div key={i} className="text-xs text-[#445B4E]">
                                        <span className="font-medium text-[#1E3328]">{h.event}</span>
                                        <span className="text-[11px] text-[#7A8E82] mx-1.5">
                                          {h.time}
                                        </span>
                                        <span className="text-[#5E7367]">— {h.note}</span>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </main>

      {/* Modal for Built-in Excluded Items */}
      {showExcludedModal && (
        <div className="fixed inset-0 z-50 bg-black/25 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl border border-[#DCE5DE] shadow-xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#E7EEE9]">
              <div>
                <h3 className="text-sm font-semibold text-[#1B2B23]">
                  {t.excludedModalTitle} ({BUILTIN_EXCLUDED.length})
                </h3>
                <p className="text-xs text-[#64796D] mt-0.5">{t.excludedModalSub}</p>
              </div>
              <button
                onClick={() => setShowExcludedModal(false)}
                className="p-1 rounded-lg hover:bg-[#F2F6F3] text-[#5B7064]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-2.5">
              {BUILTIN_EXCLUDED.map((item) => (
                <div
                  key={item.id}
                  className="p-3 rounded-xl bg-[#F8FAF8] border border-[#E4ECE6]"
                >
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-[#2A3F34]">{item.id}</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#E7EDE9] text-[#5B7064]">
                      {item.type}
                    </span>
                  </div>
                  <p className="text-xs text-[#6B7F73] mt-1">
                    {lang === 'en' ? item.reasonEn : item.reasonZh}
                  </p>
                </div>
              ))}
            </div>
            <div className="px-5 py-3 bg-[#F6F9F6] border-t border-[#E7EEE9] flex justify-end">
              <button
                onClick={() => setShowExcludedModal(false)}
                className="px-4 py-1.5 rounded-lg bg-white border border-[#D4E0D6] text-xs font-medium text-[#2C4537] hover:bg-[#EEF4EF] transition"
              >
                {t.close}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}