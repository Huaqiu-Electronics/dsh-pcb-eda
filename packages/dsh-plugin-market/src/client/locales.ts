/**
 * Copy for the plugin-market panel.
 *
 * Both languages live here, side by side, because the panel is small enough
 * that a missing key is visible immediately — and because a LookupKey-driven
 * locale registration would need the host's locale namespace plumbing for a
 * string count this size.
 *
 * @module @huaqiu/dsh-plugin-market/client/locales
 */
export const zh = {
  entryLabel: '插件市场',
  entryTooltip: '浏览、安装和分享插件',
  title: '插件市场',
  tabDiscover: '发现',
  tabInstalled: '已安装',
  search: '搜索插件',
  categoryAll: '全部',
  categoryPcb: 'PCB',
  categorySchematic: '原理图',
  categoryLibrary: '元件库',
  categoryManufacturing: '制造',
  categoryWorkflow: '工作流',
  categoryOther: '其他',
  refresh: '刷新',
  loading: '正在加载…',
  emptyCatalog: '市场暂无可安装的插件',
  emptyInstalled: '当前配置没有安装任何可选插件',
  notReachable: '无法连接插件市场',
  signInNeeded: '需要登录华秋账号才能提交插件',
  installed: '已安装',
  updateAvailable: '可更新',
  notInstalled: '未安装',
  incompatible: '版本不兼容',
  install: '安装',
  update: '更新',
  remove: '卸载',
  enable: '启用',
  disable: '禁用',
  share: '分享',
  shareTitle: '分享插件',
  shareFiles: '将打包以下文件',
  shareExcluded: '以下内容不会打包',
  shareDigest: 'SHA-512',
  shareConfirm: '上传并提交审核',
  shareUploading: '正在上传…',
  shareSubmitted: '已提交，等待审核',
  shareRetry: '重新提交',
  releaseNotes: '版本说明',
  category: '分类',
  submissionStatus: '审核状态',
  submittedAt: '提交时间',
  rejectionReason: '驳回原因',
  compatibility: '版本要求',
  versions: '版本',
  detailBack: '返回',
  close: '关闭',
  dangerRestart: '需要重启 DSH 后生效',
  showAll: '显示全部',
}

export type MarketCopy = Record<keyof typeof zh, string>

export const en: MarketCopy = {
  entryLabel: 'Plugin Market',
  entryTooltip: 'Browse, install and share plugins',
  title: 'Plugin Market',
  tabDiscover: 'Discover',
  tabInstalled: 'Installed',
  search: 'Search plugins',
  categoryAll: 'All',
  categoryPcb: 'PCB',
  categorySchematic: 'Schematic',
  categoryLibrary: 'Library',
  categoryManufacturing: 'Manufacturing',
  categoryWorkflow: 'Workflow',
  categoryOther: 'Other',
  refresh: 'Refresh',
  loading: 'Loading…',
  emptyCatalog: 'No installable plugins in the market yet',
  emptyInstalled: 'No optional plugins are installed in this profile',
  notReachable: 'The plugin market is unreachable',
  signInNeeded: 'Sign in to Huaqiu to submit a plugin',
  installed: 'Installed',
  updateAvailable: 'Update available',
  notInstalled: 'Not installed',
  incompatible: 'Incompatible',
  install: 'Install',
  update: 'Update',
  remove: 'Uninstall',
  enable: 'Enable',
  disable: 'Disable',
  share: 'Share',
  shareTitle: 'Share plugin',
  shareFiles: 'Files that will be packaged',
  shareExcluded: 'Excluded from the package',
  shareDigest: 'SHA-512',
  shareConfirm: 'Upload and submit for review',
  shareUploading: 'Uploading…',
  shareSubmitted: 'Submitted for review',
  shareRetry: 'Submit again',
  releaseNotes: 'Release notes',
  category: 'Category',
  submissionStatus: 'Review status',
  submittedAt: 'Submitted',
  rejectionReason: 'Rejection reason',
  compatibility: 'Requirements',
  versions: 'Versions',
  detailBack: 'Back',
  close: 'Close',
  dangerRestart: 'Takes effect after DSH restarts',
  showAll: 'Show all',
}

export type MarketLanguage = 'zh' | 'en'

export function copyFor(language: MarketLanguage): MarketCopy {
  return language === 'en' ? en : zh
}
