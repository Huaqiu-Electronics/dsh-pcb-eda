/**
 * 把「一个工程」读成一个 `ProjectModel`。
 *
 * 只负责生命周期：模型在 `project` / `session` / `cwd` 变化时重建，组件卸载时
 * 中止在途的读取。状态是三个值而不是布尔组合——`loading`、`model`、`error`
 * 互相排斥，用布尔拼容易出现「既在加载又有错误」这种糊在一起的状态。
 *
 * 为什么要独立成 hook：dsh 的双 pane 视图里，原理图和 PCB 是两个 pane，
 * 但它们看的是**同一个工程**。模型必须在 pane 之上建一次，否则同一份工程
 * 会被解析两遍（P1 的 file-source 缓存是按实例的，跨实例不共享）。
 */

import { useEffect, useState } from 'react'

import type { HardwareProjectInfo } from '../../../dsh-hardware-ui/src/client/model'
import { messageOf } from '../../../dsh-hardware-ui/src/client/transport'
import { buildProjectModel, type ProjectModel } from './adapters/project-model'

export interface ProjectModelState {
  /** 读取中；此时 model 一定是 undefined */
  loading: boolean
  /** 读取并解析成功时的模型；部分文件失败不算失败，见 model.failures */
  model?: ProjectModel
  /** 整个工程都建不起来时的错误（网络、授权、工程不存在） */
  error?: string
}

export function useProjectModel(
  project: HardwareProjectInfo | undefined,
  session: string,
  cwd: string,
  /** 用户是从哪个文件进来的；在模型里存在时它成为入口，否则仍用工程默认入口 */
  preferPath?: string,
): ProjectModelState {
  const [state, setState] = useState<ProjectModelState>({ loading: true })

  useEffect(() => {
    if (project === undefined) {
      setState({ loading: false })
      return
    }

    const controller = new AbortController()
    let live = true
    setState({ loading: true })

    buildProjectModel(project, { session, cwd, signal: controller.signal, preferPath })
      .then((model) => {
        if (!live) return
        setState({ loading: false, model })
      })
      .catch((cause: unknown) => {
        // 中止是「用户走开了」，不是错误
        if (!live || controller.signal.aborted) return
        setState({ loading: false, error: messageOf(cause) })
      })

    return () => {
      live = false
      controller.abort()
    }
  }, [project, session, cwd, preferPath])

  return state
}
