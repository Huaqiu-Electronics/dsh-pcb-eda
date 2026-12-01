/** HuaQiu brand dictionaries. */

export const zh = {
  name: '华秋经纬 · 硬件工作台',
  petName: '铜豆',
  tuckAway: '收起铜豆',
  sayHello: '和铜豆打个招呼',
  petHint: '点点我的铜触角。',
  petHello: '收到！触角给你回个信号。',
  petReply: '我在工位上陪你。',
  slogan: '电子设计智能体平台',
} as const

export type HuaqiuBrandKey = keyof typeof zh

export const en: Record<HuaqiuBrandKey, string> = {
  name: 'Huaqiu Weave Hardware Engineering Workbench',
  petName: 'Copperbean',
  tuckAway: 'Tuck Copperbean away',
  sayHello: 'Greet Copperbean',
  petHint: 'Tap my copper antennae.',
  petHello: 'Signal received. Waving back!',
  petReply: 'Right here at the bench with you.',
  slogan: 'Electronic Design Agent Platform',
}
