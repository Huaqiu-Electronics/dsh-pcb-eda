import React, { useState, useMemo } from 'react';
import {
  Search,
  Package,
  Sparkles,
  Download,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Upload,
  Clock,
  XCircle,
  Trash2,
  Info,
  ArrowUpCircle,
  X,
  FolderArchive,
  PlusCircle,
  LayoutGrid,
  Settings,
  MoreHorizontal,
  Folder,
  ChevronRight,
  Monitor,
  Boxes,
  MessageSquare,
  SlidersHorizontal,
} from 'lucide-react';

// --- Constants & Seed Data (Aligned with PRD v2, End-User Scope Only) ---

const CATEGORIES = [
  { id: 'all', name: 'All' },
  // Hardware Engineering
  { id: 'pcb-design', name: 'PCB Design' },
  { id: 'schematic', name: 'Schematic' },
  { id: 'pcb-layout', name: 'PCB Layout' },
  { id: 'component-mgmt', name: 'Component Mgmt' },
  { id: 'bom', name: 'BOM' },
  { id: 'design-review', name: 'Design Review' },
  { id: 'dfm', name: 'DFM' },
  { id: 'manufacturing', name: 'Manufacturing' },
  // General
  { id: 'tools', name: 'Tools' },
  { id: 'ai-agents', name: 'AI & Agents' },
  { id: 'automation', name: 'Automation' },
  { id: 'integration', name: 'Integration' },
];

const LICENSES = [
  'MIT',
  'Apache-2.0',
  'GPL-3.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'LGPL-3.0',
  'MPL-2.0',
  'Proprietary',
  'Other',
];

const INITIAL_ARTIFACTS = [
  {
    id: 'art-1',
    type: 'plugin',
    name: '@huaqiu/gerber-exporter',
    shortDescription: 'One-click Gerber RS-274X, Excellon drill, and IPC-2581 export tailored for Huaqiu PCB fabrication.',
    longDescription: `### Overview\nExports fabrication-ready packages directly from your active DSH PCB project with built-in layer mapping.\n\n### Features\n- Automatic silkscreen clipping\n- Drill file optimization\n- Pre-flight annular ring check`,
    categoryId: 'manufacturing',
    license: 'Apache-2.0',
    publisher: 'huaqiu-eda',
    status: 'active',
    latestPublishedVersion: '1.3.0',
    updatedAt: '2026-12-20T14:30:00Z',
    versions: [
      { version: '1.3.0', publishedAt: '2026-12-20T14:30:00Z', releaseNotes: 'Added IPC-2581 Rev C export and improved drill sorting.', size: '1.8 MB' },
      { version: '1.2.0', publishedAt: '2026-11-12T09:15:00Z', releaseNotes: 'Support for 6+ layer blind/buried vias.', size: '1.6 MB' },
      { version: '1.0.0', publishedAt: '2026-09-01T10:00:00Z', releaseNotes: 'Initial public release.', size: '1.2 MB' },
    ],
  },
  {
    id: 'art-2',
    type: 'skill',
    name: 'pcb-review',
    shortDescription: 'Structured schematic & layout design review checklist agent skill with IPC-2221 rules.',
    longDescription: `### Overview\nGuides the DSH agent through a rigorous PCB design review including decoupling placement, differential pair impedance, creepage/clearance, and thermal relief.\n\n### Included Resources\n- SKILL.md\n- scripts/review.py\n- references/checklist.md`,
    categoryId: 'design-review',
    license: 'MIT',
    publisher: 'alex.chen',
    status: 'active',
    latestPublishedVersion: '1.2.0',
    updatedAt: '2026-12-21T08:45:00Z',
    versions: [
      { version: '1.2.0', publishedAt: '2026-12-21T08:45:00Z', releaseNotes: 'Added high-voltage creepage table and USB-C PD checks.', size: '420 KB' },
      { version: '1.1.0', publishedAt: '2026-10-18T16:20:00Z', releaseNotes: 'Added automated netlist sanity script.', size: '390 KB' },
      { version: '1.0.0', publishedAt: '2026-08-30T11:00:00Z', releaseNotes: 'Initial skill release.', size: '310 KB' },
    ],
  },
  {
    id: 'art-3',
    type: 'plugin',
    name: '@community/bom-cost-sync',
    shortDescription: 'Real-time BOM pricing, lifecycle status, and stock availability synced from LCSC & DigiKey.',
    longDescription: `### Overview\nHighlights obsolete or low-stock parts directly inside the DSH BOM table and suggests pin-compatible alternatives.`,
    categoryId: 'bom',
    license: 'MIT',
    publisher: 'hw-builder',
    status: 'active',
    latestPublishedVersion: '2.1.0',
    updatedAt: '2026-12-18T19:10:00Z',
    versions: [
      { version: '2.1.0', publishedAt: '2026-12-18T19:10:00Z', releaseNotes: 'Batch lookup caching and CSV export.', size: '2.4 MB' },
      { version: '2.0.0', publishedAt: '2026-10-05T12:00:00Z', releaseNotes: 'Refactored API client for faster BOM scans.', size: '2.1 MB' },
    ],
  },
  {
    id: 'art-4',
    type: 'skill',
    name: 'dfm-checklist',
    shortDescription: 'Automated DFM rule validation workflow for SMT assembly, solder mask slivers, and fiducials.',
    longDescription: `### Overview\nHelps engineers catch costly assembly issues before sending boards to fab.`,
    categoryId: 'dfm',
    license: 'BSD-3-Clause',
    publisher: 'huaqiu-eda',
    status: 'active',
    latestPublishedVersion: '1.0.0',
    updatedAt: '2026-12-10T11:20:00Z',
    versions: [
      { version: '1.0.0', publishedAt: '2026-12-10T11:20:00Z', releaseNotes: 'Initial release covering SMT stencil & fiducial checks.', size: '280 KB' },
    ],
  },
  {
    id: 'art-5',
    type: 'plugin',
    name: '@dsh/impedance-calc',
    shortDescription: 'Interactive microstrip, stripline, and coplanar waveguide impedance calculator.',
    longDescription: `### Overview\nEmbeds a fast stackup impedance calculator inside the PCB Layout workspace.`,
    categoryId: 'pcb-layout',
    license: 'MIT',
    publisher: 'rf-ninja',
    status: 'active',
    latestPublishedVersion: '1.4.2',
    updatedAt: '2026-12-05T15:00:00Z',
    versions: [
      { version: '1.4.2', publishedAt: '2026-12-05T15:00:00Z', releaseNotes: 'Fixed dielectric constant interpolation for FR-4.', size: '980 KB' },
    ],
  },
  {
    id: 'art-6',
    type: 'skill',
    name: 'datasheet-extractor',
    shortDescription: 'Extracts pinout tables, absolute max ratings, and recommended land patterns from PDF datasheets.',
    longDescription: `### Overview\nConverts PDF component datasheets into structured JSON ready for schematic symbol generation.`,
    categoryId: 'component-mgmt',
    license: 'Apache-2.0',
    publisher: 'ai-hw-lab',
    status: 'active',
    latestPublishedVersion: '1.1.0',
    updatedAt: '2026-11-28T09:00:00Z',
    versions: [
      { version: '1.1.0', publishedAt: '2026-11-28T09:00:00Z', releaseNotes: 'Improved QFN/BGA pinout table parsing.', size: '510 KB' },
    ],
  },
];

// Local installed.json manifest (2 outdated artifacts so update badge = 2)
const INITIAL_INSTALLED = [
  { type: 'plugin', name: '@huaqiu/gerber-exporter', version: '1.2.0', installedAt: '2026-11-15T10:00:00Z' },
  { type: 'skill', name: 'pcb-review', version: '1.1.0', installedAt: '2026-10-20T14:22:00Z' },
  { type: 'plugin', name: '@community/bom-cost-sync', version: '2.1.0', installedAt: '2026-12-19T09:30:00Z' },
];

// Local unmanaged artifacts eligible for Share flow
const LOCAL_UNMANAGED = [
  {
    type: 'plugin',
    name: '@me/spice-quick-plot',
    version: '1.0.0',
    shortDescription: 'Quick waveform plotting helper for ngspice transient simulations.',
    categoryId: 'schematic',
    license: 'MIT',
    files: ['package.json', 'dist/index.js', 'README.md'],
  },
  {
    type: 'skill',
    name: 'emi-precheck',
    version: '0.9.0',
    shortDescription: 'Agent workflow for spotting return-path discontinuities and EMI loop antennas.',
    categoryId: 'design-review',
    license: 'Apache-2.0',
    files: ['emi-precheck/SKILL.md', 'emi-precheck/scripts/loop_check.py', 'emi-precheck/references/rules.md'],
  },
];

const INITIAL_SUBMISSIONS = [
  {
    id: 'sub-101',
    artifactType: 'skill',
    artifactName: 'emi-precheck',
    version: '1.0.0',
    shortDescription: 'Agent workflow for spotting return-path discontinuities and EMI loop antennas.',
    categoryId: 'design-review',
    license: 'Apache-2.0',
    releaseNotes: 'Initial public submission with return-path rules.',
    status: 'pending',
    submittedAt: '2026-12-22T16:40:00Z',
    reviewReason: null,
    uploadId: 'upl_8f92a1c4',
  },
  {
    id: 'sub-102',
    artifactType: 'plugin',
    artifactName: '@me/drc-badge',
    version: '1.0.0',
    shortDescription: 'Shows live DRC error count in the DSH status bar.',
    categoryId: 'pcb-design',
    license: 'MIT',
    releaseNotes: 'First release.',
    status: 'rejected',
    submittedAt: '2026-12-18T11:10:00Z',
    reviewReason: 'Missing license field inside package.json and README lacks usage instructions.',
    uploadId: 'upl_2b44d9e1',
  },
  {
    id: 'sub-103',
    artifactType: 'plugin',
    artifactName: '@me/bom-diff-view',
    version: '1.1.0',
    shortDescription: 'Side-by-side BOM revision diff viewer inside DSH.',
    categoryId: 'bom',
    license: 'MIT',
    releaseNotes: 'Added CSV export.',
    status: 'approved',
    submittedAt: '2026-12-10T09:00:00Z',
    reviewReason: null,
    uploadId: 'upl_4d19a0f8',
  },
];

// --- Helpers ---

function compareSemver(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) > (pb[i] || 0)) return 1;
    if ((pa[i] || 0) < (pb[i] || 0)) return -1;
  }
  return 0;
}

function isValidStrictSemver(v) {
  return /^\d+\.\d+\.\d+$/.test(v.trim());
}

function formatDate(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function getCategoryName(id) {
  return CATEGORIES.find((c) => c.id === id)?.name || id;
}

// --- Main Application ---

export default function App() {
  const [activeTab, setActiveTab] = useState('discover'); // discover | installed | share | submissions
  const [artifacts] = useState(INITIAL_ARTIFACTS);
  const [installed, setInstalled] = useState(INITIAL_INSTALLED);
  const [submissions, setSubmissions] = useState(INITIAL_SUBMISSIONS);

  // Discover filters
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('all'); // all | plugin | skill
  const [categoryFilter, setCategoryFilter] = useState('all');

  // Detail modal
  const [selectedArtifactId, setSelectedArtifactId] = useState(null);
  const [selectedVersion, setSelectedVersion] = useState(null);
  const [installFeedback, setInstallFeedback] = useState(null);

  // Update state
  const [isUpdatingAll, setIsUpdatingAll] = useState(false);
  const [updateStatusMap, setUpdateStatusMap] = useState({});
  const [lastCheckTime, setLastCheckTime] = useState('Just now');

  // Toast
  const [toast, setToast] = useState(null);
  const showToast = (message, tone = 'info') => {
    setToast({ message, tone });
    setTimeout(() => setToast(null), 3200);
  };

  // Share form state
  const shareCandidates = useMemo(() => {
    const list = [...LOCAL_UNMANAGED];
    installed.forEach((inst) => {
      if (!list.some((x) => x.type === inst.type && x.name === inst.name)) {
        const meta = artifacts.find((a) => a.type === inst.type && a.name === inst.name);
        list.push({
          type: inst.type,
          name: inst.name,
          version: inst.version,
          shortDescription: meta?.shortDescription || '',
          categoryId: meta?.categoryId || 'tools',
          license: meta?.license || 'MIT',
          files:
            inst.type === 'plugin'
              ? ['package.json', 'dist/index.js', 'README.md']
              : [`${inst.name}/SKILL.md`, `${inst.name}/scripts/main.py`, `${inst.name}/references/guide.md`],
        });
      }
    });
    return list;
  }, [installed, artifacts]);

  const [shareKey, setShareKey] = useState(`${LOCAL_UNMANAGED[0].type}:${LOCAL_UNMANAGED[0].name}`);
  const [shareForm, setShareForm] = useState({
    version: LOCAL_UNMANAGED[0].version,
    shortDescription: LOCAL_UNMANAGED[0].shortDescription,
    categoryId: LOCAL_UNMANAGED[0].categoryId,
    license: LOCAL_UNMANAGED[0].license,
    releaseNotes: 'Initial marketplace release.',
  });
  const [shareSubmitting, setShareSubmitting] = useState(false);

  // Derived updates
  const availableUpdates = useMemo(() => {
    return installed
      .map((inst) => {
        const art = artifacts.find((a) => a.type === inst.type && a.name === inst.name);
        if (!art) return null;
        if (compareSemver(art.latestPublishedVersion, inst.version) > 0) {
          return {
            artifact: art,
            installedVersion: inst.version,
            latestVersion: art.latestPublishedVersion,
          };
        }
        return null;
      })
      .filter(Boolean);
  }, [installed, artifacts]);

  // Filtered catalog
  const filteredArtifacts = useMemo(() => {
    return artifacts
      .filter((a) => (typeFilter === 'all' ? true : a.type === typeFilter))
      .filter((a) => (categoryFilter === 'all' ? true : a.categoryId === categoryFilter))
      .filter((a) => {
        if (!searchQuery.trim()) return true;
        const q = searchQuery.toLowerCase();
        return (
          a.name.toLowerCase().includes(q) ||
          a.shortDescription.toLowerCase().includes(q) ||
          a.publisher.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
  }, [artifacts, typeFilter, categoryFilter, searchQuery]);

  const selectedArtifact = useMemo(
    () => artifacts.find((a) => a.id === selectedArtifactId) || null,
    [artifacts, selectedArtifactId]
  );

  const getInstalledRecord = (art) =>
    installed.find((i) => i.type === art.type && i.name === art.name) || null;

  // --- Handlers ---

  const openDetail = (art) => {
    setSelectedArtifactId(art.id);
    setSelectedVersion(art.latestPublishedVersion);
    setInstallFeedback(null);
  };

  const handleInstall = (art, versionToInstall) => {
    const version = versionToInstall || art.latestPublishedVersion;
    const key = `${art.type}:${art.name}`;
    setUpdateStatusMap((prev) => ({ ...prev, [key]: 'updating' }));
    setInstallFeedback(null);

    setTimeout(() => {
      setInstalled((prev) => {
        const exists = prev.find((i) => i.type === art.type && i.name === art.name);
        if (exists) {
          return prev.map((i) =>
            i.type === art.type && i.name === art.name
              ? { ...i, version, installedAt: new Date().toISOString() }
              : i
          );
        }
        return [
          ...prev,
          { type: art.type, name: art.name, version, installedAt: new Date().toISOString() },
        ];
      });
      setUpdateStatusMap((prev) => ({ ...prev, [key]: 'success' }));
      const msg = `${art.name} v${version} installed via ${
        art.type === 'plugin' ? 'native DSH plugin manager' : 'atomic user-level skill swap'
      }.`;
      setInstallFeedback({ type: 'success', message: msg });
      showToast(msg, 'success');
    }, 550);
  };

  const handleRemove = (item) => {
    setInstalled((prev) => prev.filter((i) => !(i.type === item.type && i.name === item.name)));
    showToast(`Removed ${item.name} and updated installed.json.`, 'info');
  };

  const handleUpdateAll = () => {
    if (availableUpdates.length === 0 || isUpdatingAll) return;
    setIsUpdatingAll(true);
    setTimeout(() => {
      setInstalled((prev) =>
        prev.map((item) => {
          const upd = availableUpdates.find(
            (u) => u.artifact.type === item.type && u.artifact.name === item.name
          );
          return upd ? { ...item, version: upd.latestVersion, installedAt: new Date().toISOString() } : item;
        })
      );
      setIsUpdatingAll(false);
      showToast(`Updated ${availableUpdates.length} artifact(s) successfully.`, 'success');
    }, 800);
  };

  const handleCheckUpdates = () => {
    setLastCheckTime(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
    showToast(
      `Reconciled installed.json — ${availableUpdates.length} update(s) available.`,
      availableUpdates.length > 0 ? 'info' : 'success'
    );
  };

  const handleSelectShareCandidate = (key) => {
    setShareKey(key);
    const cand = shareCandidates.find((c) => `${c.type}:${c.name}` === key);
    if (cand) {
      setShareForm({
        version: cand.version,
        shortDescription: cand.shortDescription,
        categoryId: cand.categoryId,
        license: cand.license,
        releaseNotes: `Release ${cand.version}`,
      });
    }
  };

  const handleSubmitShare = (e) => {
    e.preventDefault();
    const cand = shareCandidates.find((c) => `${c.type}:${c.name}` === shareKey);
    if (!cand) return;

    if (!isValidStrictSemver(shareForm.version)) {
      showToast('Version must follow strict SemVer (MAJOR.MINOR.PATCH).', 'error');
      return;
    }

    const existingArt = artifacts.find((a) => a.type === cand.type && a.name === cand.name);
    if (existingArt && compareSemver(shareForm.version, existingArt.latestPublishedVersion) <= 0) {
      showToast(`Version must be > ${existingArt.latestPublishedVersion}.`, 'error');
      return;
    }

    setShareSubmitting(true);
    setTimeout(() => {
      const newSub = {
        id: `sub-${Math.floor(Math.random() * 900 + 200)}`,
        artifactType: cand.type,
        artifactName: cand.name,
        version: shareForm.version.trim(),
        shortDescription: shareForm.shortDescription.trim(),
        categoryId: shareForm.categoryId,
        license: shareForm.license,
        releaseNotes: shareForm.releaseNotes.trim(),
        status: 'pending',
        submittedAt: new Date().toISOString(),
        reviewReason: null,
        uploadId: `upl_${Math.random().toString(16).slice(2, 10)}`,
      };
      setSubmissions((prev) => [newSub, ...prev]);
      setShareSubmitting(false);
      showToast(`Uploaded (${newSub.uploadId}) and submitted ${cand.name} v${newSub.version} for review.`, 'success');
      setActiveTab('submissions');
    }, 650);
  };

  const activeShareCandidate =
    shareCandidates.find((c) => `${c.type}:${c.name}` === shareKey) || shareCandidates[0];

  // --- Render (Matching 华秋智联 / DSH Desktop light sage workspace) ---

  return (
    <div className="h-screen w-full flex flex-col bg-[#fbfcfa] text-[#1f2937] font-sans overflow-hidden select-none">
      {/* DSH Desktop Top Menu Bar */}
      <div className="h-8 shrink-0 bg-[#eef2ec] border-b border-[#e0e6dc] px-3 flex items-center gap-4 text-[12px] text-[#374151]">
        <span className="font-medium text-[#111827]">应用</span>
        <span className="hover:text-[#111827] cursor-pointer">编辑</span>
        <span className="hover:text-[#111827] cursor-pointer">设计</span>
        <span className="hover:text-[#111827] cursor-pointer">评审</span>
        <span className="hover:text-[#111827] cursor-pointer">制造</span>
        <span className="hover:text-[#111827] cursor-pointer">订单</span>
        <span className="hover:text-[#111827] cursor-pointer">工具</span>
      </div>

      {/* Main Split: Left DSH Sidebar + Right Workspace */}
      <div className="flex-1 flex min-h-0">
        {/* Left Sidebar (matching 华秋智联 sage aesthetic) */}
        <aside className="w-[216px] shrink-0 bg-[#eef2ec] border-r border-[#e0e6dc] flex flex-col">
          {/* Brand */}
          <div className="px-4 pt-3.5 pb-2.5 flex items-baseline gap-2">
            <span className="text-[15px] font-bold tracking-tight text-[#111827]">华秋智联</span>
            <span className="text-[11px] text-[#6b7280]">硬件工作台</span>
          </div>

          {/* New Session Button */}
          <div className="px-3 mb-3">
            <button className="w-full h-9 rounded-lg bg-[#e5ece2] hover:bg-[#dce5d8] border border-[#d2dcd0] text-[13px] font-medium text-[#1f2937] flex items-center justify-center gap-1.5 transition-colors">
              <PlusCircle className="w-3.5 h-3.5 text-[#374151]" />
              新会话
            </button>
          </div>

          {/* Host Navigation */}
          <nav className="px-2 space-y-0.5 text-[13px]">
            <button
              onClick={() => setActiveTab('discover')}
              className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg bg-[#dde5da] text-[#111827] font-medium"
            >
              <span className="flex items-center gap-2.5">
                <LayoutGrid className="w-4 h-4 text-[#2d3b2d]" />
                <span>插件市场</span>
              </span>
              {availableUpdates.length > 0 && (
                <span className="px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-amber-500 text-white leading-none">
                  {availableUpdates.length}
                </span>
              )}
            </button>

            <button className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[#4b5563] hover:bg-[#e5ece2] transition-colors">
              <Boxes className="w-4 h-4 text-[#6b7280]" />
              <span>技能中枢</span>
            </button>
            <button className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[#4b5563] hover:bg-[#e5ece2] transition-colors">
              <Monitor className="w-4 h-4 text-[#6b7280]" />
              <span>桌面控制</span>
            </button>
            <button className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[#4b5563] hover:bg-[#e5ece2] transition-colors">
              <MoreHorizontal className="w-4 h-4 text-[#6b7280]" />
              <span>更多</span>
            </button>
          </nav>

          {/* Workspace Tree */}
          <div className="px-3 mt-5 flex-1">
            <div className="flex items-center justify-between text-[11px] text-[#6b7280] px-1 mb-2">
              <span>工作区</span>
              <Search className="w-3.5 h-3.5" />
            </div>
            <div className="space-y-1 text-[12.5px] text-[#374151]">
              <div className="flex items-center gap-2 px-1.5 py-1.5 rounded-md hover:bg-[#e5ece2] cursor-pointer">
                <Folder className="w-3.5 h-3.5 text-[#6b7280]" />
                <span>pcb-projects</span>
              </div>
              <div className="pl-7 py-1 text-[12px] text-[#4b5563] hover:text-[#111827] cursor-pointer">
                新会话
              </div>
              <div className="flex items-center gap-2 px-1.5 py-1.5 rounded-md hover:bg-[#e5ece2] cursor-pointer">
                <Folder className="w-3.5 h-3.5 text-[#6b7280]" />
                <span>默认工作区</span>
              </div>
            </div>
          </div>

          {/* Bottom User & Settings */}
          <div className="p-3 border-t border-[#e0e6dc] space-y-2 text-[12.5px] text-[#374151]">
            <div className="flex items-center gap-2 px-1.5 py-1">
              <div className="w-6 h-6 rounded-full bg-[#cbd5c7] text-[#1f2937] flex items-center justify-center text-[11px] font-semibold">
                U
              </div>
              <span>老铁</span>
            </div>
            <div className="flex items-center gap-2 px-1.5 py-1 text-[#4b5563] hover:text-[#111827] cursor-pointer">
              <Settings className="w-4 h-4 text-[#6b7280]" />
              <span>设置</span>
            </div>
          </div>
        </aside>

        {/* Right Embedded Market Workspace */}
        <main className="flex-1 bg-[#fbfcfa] overflow-y-auto">
          <div className="max-w-[1040px] mx-auto px-8 py-6">
            {/* Market Header (matching community dsh-market layout) */}
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div className="flex items-baseline gap-2.5">
                <div className="flex items-center gap-2">
                  <LayoutGrid className="w-4 h-4 text-[#111827]" />
                  <h1 className="text-[16px] font-bold text-[#111827]">Plugin Market</h1>
                </div>
                <span className="text-[12.5px] text-[#6b7280]">
                  Discover plugins and skills for DSH Desktop
                </span>
              </div>
              <div className="flex items-center gap-3 text-[12px] text-[#6b7280]">
                <span>huaqiu-market</span>
                <button
                  onClick={() => setActiveTab('share')}
                  className="text-[#1f2937] hover:underline font-medium flex items-center gap-1"
                >
                  Submit artifact ↗
                </button>
              </div>
            </div>

            {/* Horizontal Sub-Navigation Tabs */}
            <div className="flex items-center justify-between border-b border-[#e5e7eb] mb-5">
              <div className="flex items-center gap-6 text-[13.5px]">
                {[
                  { id: 'discover', label: 'Discover' },
                  {
                    id: 'installed',
                    label: `Installed (${installed.length})`,
                    badge: availableUpdates.length,
                  },
                  { id: 'share', label: 'Share Artifact' },
                  { id: 'submissions', label: 'My Submissions' },
                ].map((tab) => {
                  const isActive = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      onClick={() => setActiveTab(tab.id)}
                      className={`pb-2.5 -mb-px flex items-center gap-1.5 transition-colors border-b-2 ${
                        isActive
                          ? 'border-[#111827] text-[#111827] font-semibold'
                          : 'border-transparent text-[#6b7280] hover:text-[#111827]'
                      }`}
                    >
                      <span>{tab.label}</span>
                      {tab.badge > 0 && (
                        <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded-full bg-amber-100 text-amber-800 border border-amber-200 leading-none">
                          {tab.badge} upd
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              <button
                onClick={handleCheckUpdates}
                className="pb-2 text-[12px] text-[#4b5563] hover:text-[#111827] flex items-center gap-1"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Check updates
              </button>
            </div>

            {/* ==================== DISCOVER TAB ==================== */}
            {activeTab === 'discover' && (
              <div className="space-y-4">
                {/* Search Bar */}
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="relative flex-1 min-w-[240px]">
                    <Search className="w-4 h-4 text-[#9ca3af] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search plugins and skills, e.g. gerber, pcb-review, bom..."
                      className="w-full pl-9 pr-3 py-2 rounded-lg bg-white border border-[#e5e7eb] text-[13px] text-[#111827] placeholder:text-[#9ca3af] focus:outline-none focus:border-[#9ca3af]"
                    />
                  </div>
                  <div className="flex items-center p-0.5 rounded-lg bg-[#f3f4f6] border border-[#e5e7eb] text-[12px]">
                    {[
                      { id: 'all', label: 'All' },
                      { id: 'plugin', label: 'Plugins' },
                      { id: 'skill', label: 'Skills' },
                    ].map((t) => (
                      <button
                        key={t.id}
                        onClick={() => setTypeFilter(t.id)}
                        className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                          typeFilter === t.id
                            ? 'bg-white text-[#111827] shadow-sm'
                            : 'text-[#6b7280] hover:text-[#111827]'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Category Filter Pills (matching community dsh-market) */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {CATEGORIES.map((cat) => {
                    const active = categoryFilter === cat.id;
                    return (
                      <button
                        key={cat.id}
                        onClick={() => setCategoryFilter(cat.id)}
                        className={`px-3 py-1 rounded-full text-[12px] border transition-colors ${
                          active
                            ? 'bg-[#e5e7eb] border-[#9ca3af] text-[#111827] font-medium'
                            : 'bg-white border-[#e5e7eb] text-[#4b5563] hover:bg-[#f3f4f6]'
                        }`}
                      >
                        {cat.name}
                      </button>
                    );
                  })}
                </div>

                {/* Artifact Cards Grid */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 pt-1">
                  {filteredArtifacts.map((art) => {
                    const inst = getInstalledRecord(art);
                    const hasUpdate = inst && compareSemver(art.latestPublishedVersion, inst.version) > 0;

                    return (
                      <div
                        key={art.id}
                        onClick={() => openDetail(art)}
                        className="p-4 rounded-xl bg-white border border-[#e5e7eb] hover:border-[#cbd5e1] hover:shadow-sm transition-all cursor-pointer flex flex-col justify-between"
                      >
                        <div>
                          <div className="flex items-start justify-between gap-2 mb-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <div
                                className={`w-7 h-7 rounded-md flex items-center justify-center shrink-0 ${
                                  art.type === 'plugin'
                                    ? 'bg-blue-50 text-blue-600'
                                    : 'bg-emerald-50 text-emerald-600'
                                }`}
                              >
                                {art.type === 'plugin' ? (
                                  <Package className="w-4 h-4" />
                                ) : (
                                  <Sparkles className="w-4 h-4" />
                                )}
                              </div>
                              <div className="min-w-0">
                                <div className="text-[13.5px] font-semibold text-[#111827] truncate">
                                  {art.name}
                                </div>
                                <div className="text-[11px] text-[#6b7280] flex items-center gap-1">
                                  <span>{art.publisher}</span>
                                  <span>·</span>
                                  <span className="font-mono">v{art.latestPublishedVersion}</span>
                                </div>
                              </div>
                            </div>

                            {hasUpdate ? (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleInstall(art, art.latestPublishedVersion);
                                }}
                                className="shrink-0 px-2.5 py-1 rounded-md text-[11px] font-medium bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100"
                              >
                                Update
                              </button>
                            ) : inst ? (
                              <span className="shrink-0 px-2 py-1 text-[11px] font-medium text-emerald-700 flex items-center gap-0.5">
                                <CheckCircle2 className="w-3.5 h-3.5" /> Installed
                              </span>
                            ) : (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleInstall(art, art.latestPublishedVersion);
                                }}
                                className="shrink-0 px-2.5 py-1 rounded-md text-[11px] font-medium bg-white border border-[#d1d5db] text-[#111827] hover:bg-[#f3f4f6]"
                              >
                                Install
                              </button>
                            )}
                          </div>

                          <p className="text-[12.5px] text-[#4b5563] leading-relaxed line-clamp-3 mb-3">
                            {art.shortDescription}
                          </p>
                        </div>

                        <div className="flex items-center justify-between pt-2.5 border-t border-[#f3f4f6] text-[11px] text-[#6b7280]">
                          <div className="flex items-center gap-1.5">
                            <span className="px-2 py-0.5 rounded bg-[#f3f4f6] text-[#4b5563]">
                              {getCategoryName(art.categoryId)}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-[#f3f4f6] text-[#6b7280] capitalize">
                              {art.type}
                            </span>
                          </div>
                          <span>{art.license}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {filteredArtifacts.length === 0 && (
                  <div className="text-center py-14 text-[13px] text-[#6b7280]">
                    No published artifacts match your filters.
                  </div>
                )}
              </div>
            )}

            {/* ==================== INSTALLED TAB ==================== */}
            {activeTab === 'installed' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-white border border-[#e5e7eb]">
                  <div className="text-[12.5px] text-[#4b5563]">
                    Tracked in <code className="text-[#111827] bg-[#f3f4f6] px-1.5 py-0.5 rounded">installed.json</code> · Last checked: {lastCheckTime}
                  </div>
                  {availableUpdates.length > 0 && (
                    <button
                      onClick={handleUpdateAll}
                      disabled={isUpdatingAll}
                      className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-[12px] font-medium bg-[#111827] hover:bg-[#1f2937] text-white transition-colors disabled:opacity-50"
                    >
                      <ArrowUpCircle className="w-3.5 h-3.5" />
                      {isUpdatingAll ? 'Updating All...' : `Update All (${availableUpdates.length})`}
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {installed.map((item) => {
                    const art = artifacts.find((a) => a.type === item.type && a.name === item.name);
                    const latest = art?.latestPublishedVersion || item.version;
                    const hasUpdate = art && compareSemver(latest, item.version) > 0;
                    const key = `${item.type}:${item.name}`;

                    return (
                      <div
                        key={key}
                        className="p-4 rounded-xl bg-white border border-[#e5e7eb] flex flex-col justify-between gap-3"
                      >
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="text-[14px] font-semibold text-[#111827]">
                                {item.name}
                              </div>
                              <div className="text-[11.5px] text-[#6b7280] mt-0.5">
                                <span className="font-mono">v{item.version}</span> · Installed {formatDate(item.installedAt)}
                              </div>
                            </div>
                            <span className="px-2 py-0.5 rounded bg-[#f3f4f6] text-[#4b5563] text-[10.5px] uppercase font-medium">
                              {item.type}
                            </span>
                          </div>
                          {art && (
                            <p className="text-[12.5px] text-[#4b5563] mt-2 line-clamp-2">
                              {art.shortDescription}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center justify-between pt-2.5 border-t border-[#f3f4f6]">
                          <div className="flex items-center gap-2">
                            {hasUpdate ? (
                              <button
                                onClick={() => handleInstall(art, latest)}
                                className="px-2.5 py-1 rounded-md text-[11.5px] font-medium bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 flex items-center gap-1"
                              >
                                <ArrowUpCircle className="w-3.5 h-3.5" />
                                Update to v{latest}
                              </button>
                            ) : (
                              <span className="text-[11.5px] text-emerald-700 font-medium flex items-center gap-1">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                                Up to date
                              </span>
                            )}
                          </div>
                          <button
                            onClick={() => handleRemove(item)}
                            className="text-[11.5px] text-[#6b7280] hover:text-red-600 flex items-center gap-1"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Remove
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* ==================== SHARE ARTIFACT TAB ==================== */}
            {activeTab === 'share' && (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                <form
                  onSubmit={handleSubmitShare}
                  className="lg:col-span-2 p-5 rounded-xl bg-white border border-[#e5e7eb] space-y-4"
                >
                  <div>
                    <label className="block text-[12px] font-medium text-[#374151] mb-1.5">
                      Select Locally Installed Artifact
                    </label>
                    <select
                      value={shareKey}
                      onChange={(e) => handleSelectShareCandidate(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-[#fbfcfa] border border-[#d1d5db] text-[13px] text-[#111827]"
                    >
                      {shareCandidates.map((c) => (
                        <option key={`${c.type}:${c.name}`} value={`${c.type}:${c.name}`}>
                          [{c.type.toUpperCase()}] {c.name} (local v{c.version})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-[12px] font-medium text-[#374151] mb-1.5">
                        Version (MAJOR.MINOR.PATCH)
                      </label>
                      <input
                        value={shareForm.version}
                        onChange={(e) => setShareForm({ ...shareForm, version: e.target.value })}
                        className="w-full px-3 py-2 rounded-lg bg-[#fbfcfa] border border-[#d1d5db] text-[13px] font-mono text-[#111827]"
                        required
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] font-medium text-[#374151] mb-1.5">
                        Category
                      </label>
                      <select
                        value={shareForm.categoryId}
                        onChange={(e) => setShareForm({ ...shareForm, categoryId: e.target.value })}
                        className="w-full px-3 py-2 rounded-lg bg-[#fbfcfa] border border-[#d1d5db] text-[13px] text-[#111827]"
                      >
                        {CATEGORIES.filter((c) => c.id !== 'all').map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[12px] font-medium text-[#374151] mb-1.5">
                      Short Description
                    </label>
                    <input
                      value={shareForm.shortDescription}
                      onChange={(e) => setShareForm({ ...shareForm, shortDescription: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg bg-[#fbfcfa] border border-[#d1d5db] text-[13px] text-[#111827]"
                      required
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-[12px] font-medium text-[#374151] mb-1.5">
                        License
                      </label>
                      <select
                        value={shareForm.license}
                        onChange={(e) => setShareForm({ ...shareForm, license: e.target.value })}
                        className="w-full px-3 py-2 rounded-lg bg-[#fbfcfa] border border-[#d1d5db] text-[13px] text-[#111827]"
                      >
                        {LICENSES.map((l) => (
                          <option key={l} value={l}>
                            {l}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[12px] font-medium text-[#374151] mb-1.5">
                        Release Notes
                      </label>
                      <input
                        value={shareForm.releaseNotes}
                        onChange={(e) => setShareForm({ ...shareForm, releaseNotes: e.target.value })}
                        className="w-full px-3 py-2 rounded-lg bg-[#fbfcfa] border border-[#d1d5db] text-[13px] text-[#111827]"
                      />
                    </div>
                  </div>

                  <div className="pt-2 flex justify-end">
                    <button
                      type="submit"
                      disabled={shareSubmitting}
                      className="px-4 py-2 rounded-lg text-[13px] font-medium bg-[#111827] hover:bg-[#1f2937] text-white flex items-center gap-2 disabled:opacity-50"
                    >
                      <Upload className="w-4 h-4" />
                      {shareSubmitting ? 'Submitting...' : 'Package & Submit for Review'}
                    </button>
                  </div>
                </form>

                {/* Auto-generated huaqiu-market.json Preview */}
                <div className="p-5 rounded-xl bg-white border border-[#e5e7eb] space-y-3">
                  <div className="flex items-center gap-2 text-[13px] font-semibold text-[#111827]">
                    <FolderArchive className="w-4 h-4 text-[#4b5563]" />
                    Auto-Packaged ZIP Preview
                  </div>
                  <p className="text-[12px] text-[#6b7280] leading-relaxed">
                    <code className="text-[#111827] bg-[#f3f4f6] px-1 rounded">huaqiu-market.json</code> is automatically injected at the ZIP root during packaging.
                  </p>
                  <div className="rounded-lg bg-[#f9fafb] border border-[#e5e7eb] p-3 font-mono text-[11px] text-[#374151]">
                    <div className="text-[#6b7280] mb-1">
                      {activeShareCandidate.name.replace('@', '').replace('/', '-')}-{shareForm.version}.zip
                    </div>
                    <div className="text-emerald-700 font-medium">├── huaqiu-market.json</div>
                    {activeShareCandidate.files.map((f, i) => (
                      <div key={f}>
                        {i === activeShareCandidate.files.length - 1 ? '└── ' : '├── '}
                        {f}
                      </div>
                    ))}
                  </div>
                  <pre className="rounded-lg bg-[#f9fafb] border border-[#e5e7eb] p-3 font-mono text-[11px] text-[#1f2937] overflow-x-auto">
{JSON.stringify(
  {
    schemaVersion: 1,
    type: activeShareCandidate.type,
    name: activeShareCandidate.name,
    version: shareForm.version,
  },
  null,
  2
)}
                  </pre>
                </div>
              </div>
            )}

            {/* ==================== MY SUBMISSIONS TAB ==================== */}
            {activeTab === 'submissions' && (
              <div className="space-y-3">
                {submissions.map((sub) => (
                  <div
                    key={sub.id}
                    className="p-4 rounded-xl bg-white border border-[#e5e7eb] space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-[#f3f4f6] text-[#4b5563] text-[10.5px] uppercase font-semibold">
                          {sub.artifactType}
                        </span>
                        <span className="text-[14px] font-semibold text-[#111827]">
                          {sub.artifactName}
                        </span>
                        <span className="text-[12px] font-mono text-[#6b7280]">v{sub.version}</span>
                      </div>

                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11.5px] font-medium flex items-center gap-1 border ${
                          sub.status === 'approved'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : sub.status === 'rejected'
                            ? 'bg-red-50 text-red-700 border-red-200'
                            : 'bg-amber-50 text-amber-800 border-amber-200'
                        }`}
                      >
                        {sub.status === 'approved' && <CheckCircle2 className="w-3.5 h-3.5" />}
                        {sub.status === 'rejected' && <XCircle className="w-3.5 h-3.5" />}
                        {sub.status === 'pending' && <Clock className="w-3.5 h-3.5" />}
                        {sub.status.charAt(0).toUpperCase() + sub.status.slice(1)}
                      </span>
                    </div>

                    <div className="text-[12px] text-[#6b7280]">
                      Submitted {formatDate(sub.submittedAt)} · {getCategoryName(sub.categoryId)} · {sub.license} · uploadId: <span className="font-mono">{sub.uploadId}</span>
                    </div>

                    {sub.status === 'rejected' && sub.reviewReason && (
                      <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-[12px] text-red-800 flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                        <span>
                          <strong>Review feedback:</strong> {sub.reviewReason}
                        </span>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </main>
      </div>

      {/* ==================== ARTIFACT DETAIL MODAL ==================== */}
      {selectedArtifact && (
        <div
          className="fixed inset-0 z-50 bg-black/30 backdrop-blur-[1px] flex items-center justify-center p-4"
          onClick={() => setSelectedArtifactId(null)}
        >
          <div
            className="w-full max-w-xl rounded-2xl bg-white border border-[#e5e7eb] shadow-xl overflow-hidden flex flex-col max-h-[85vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-5 border-b border-[#f3f4f6] flex items-start justify-between gap-4">
              <div>
                <h2 className="text-[17px] font-bold text-[#111827]">{selectedArtifact.name}</h2>
                <div className="text-[12px] text-[#6b7280] mt-0.5">
                  {selectedArtifact.type} · by {selectedArtifact.publisher} · {selectedArtifact.license} · {getCategoryName(selectedArtifact.categoryId)}
                </div>
              </div>
              <button
                onClick={() => setSelectedArtifactId(null)}
                className="p-1 rounded-lg text-[#6b7280] hover:bg-[#f3f4f6]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              <p className="text-[13px] text-[#374151] leading-relaxed">
                {selectedArtifact.shortDescription}
              </p>

              <div className="p-3.5 rounded-xl bg-[#f9fafb] border border-[#e5e7eb] flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-[12px]">
                  <span className="text-[#6b7280]">Version:</span>
                  <select
                    value={selectedVersion || selectedArtifact.latestPublishedVersion}
                    onChange={(e) => setSelectedVersion(e.target.value)}
                    className="px-2 py-1 rounded-md bg-white border border-[#d1d5db] font-mono text-[12px] text-[#111827]"
                  >
                    {selectedArtifact.versions.map((v) => (
                      <option key={v.version} value={v.version}>
                        v{v.version} ({v.size})
                      </option>
                    ))}
                  </select>
                </div>

                {(() => {
                  const inst = getInstalledRecord(selectedArtifact);
                  const targetV = selectedVersion || selectedArtifact.latestPublishedVersion;
                  const isSame = inst && inst.version === targetV;
                  const isUpd = inst && compareSemver(targetV, inst.version) > 0;
                  return (
                    <button
                      onClick={() => handleInstall(selectedArtifact, targetV)}
                      disabled={isSame}
                      className={`px-3.5 py-1.5 rounded-lg text-[12px] font-medium flex items-center gap-1.5 ${
                        isSame
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 cursor-default'
                          : isUpd
                          ? 'bg-amber-500 hover:bg-amber-600 text-white'
                          : 'bg-[#111827] hover:bg-[#1f2937] text-white'
                      }`}
                    >
                      {isSame ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5" /> Installed v{targetV}
                        </>
                      ) : isUpd ? (
                        <>
                          <ArrowUpCircle className="w-3.5 h-3.5" /> Update to v{targetV}
                        </>
                      ) : (
                        <>
                          <Download className="w-3.5 h-3.5" /> Install v{targetV}
                        </>
                      )}
                    </button>
                  );
                })()}
              </div>

              {installFeedback && (
                <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-[12px] text-emerald-800 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>{installFeedback.message}</span>
                </div>
              )}

              <div>
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#6b7280] mb-1.5">
                  Version History
                </h3>
                <div className="space-y-2">
                  {selectedArtifact.versions.map((v) => (
                    <div
                      key={v.version}
                      className="p-3 rounded-lg bg-[#f9fafb] border border-[#e5e7eb] flex items-start justify-between gap-3"
                    >
                      <div>
                        <div className="text-[12px] font-mono font-semibold text-[#111827]">
                          v{v.version}
                        </div>
                        <div className="text-[12px] text-[#4b5563] mt-0.5">{v.releaseNotes}</div>
                      </div>
                      <div className="text-[11px] text-[#6b7280] shrink-0">
                        {formatDate(v.publishedAt)}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Toast */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-xl text-[12.5px] font-medium shadow-lg border flex items-center gap-2 ${
            toast.tone === 'error'
              ? 'bg-red-50 border-red-200 text-red-800'
              : toast.tone === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-white border-[#d1d5db] text-[#111827]'
          }`}
        >
          {toast.tone === 'error' ? (
            <AlertTriangle className="w-4 h-4 text-red-600" />
          ) : toast.tone === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          ) : (
            <Info className="w-4 h-4 text-blue-600" />
          )}
          <span>{toast.message}</span>
        </div>
      )}
    </div>
  );
}