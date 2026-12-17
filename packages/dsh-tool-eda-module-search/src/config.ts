import Schema from '@deepseek-ai/schemastery'
import { Config as SearchConfig, type Config as SearchOptions } from './tools.ts'
import { Config as DownloadConfig, type Config as DownloadOptions } from './download-core/index.ts'

export interface Config {
  search: SearchOptions
  download: DownloadOptions
}

export type Input = { [K in keyof Config]?: Partial<Config[K]> }

export const Config: Schema<Input, Config> = Schema.object({
  search: SearchConfig.default(SearchConfig({})),
  download: DownloadConfig.default(DownloadConfig({})),
})
