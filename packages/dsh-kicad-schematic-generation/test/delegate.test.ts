import assert from 'node:assert/strict'
import { join, resolve, sep } from 'node:path'
import { test } from 'node:test'
import { canDelegate, drawingTool, type DrawingHost } from '../src/delegate-drawing.ts'

const cwd = resolve('workspace')
const args = { inputDir: 'fixed', outputDir: 'candidate' }
function setup() {
  const calls: Parameters<DrawingHost['subagents']['startActivation']>[0][] = []
  const agent = { id: 'parent', session: { header: { cwd } }, options: {} }
  const controller = new AbortController()
  const exec = { agent, signal: controller.signal }
  const files = new Map([
    ['README.md', 'LDO'],
    ['bom.csv', 'ref,value,symbol,mpn\nU1,"A,B",TaskParts:A,X'],
    ['target_netlist.json', JSON.stringify({
      format: 'fixed-board-schematic-v1.0', components: [{ ref: 'U1', symbol: 'TaskParts:A' }], nets: [],
    })],
    ['task_symbols.kicad_sym', '(kicad_symbol_lib (symbol "A"))'],
    ['sym-lib-table', '(sym_lib_table (lib (name "TaskParts")(uri "${KIPRJMOD}/task_symbols.kicad_sym")))'],
  ].map(([name, text]) => [join(cwd, 'fixed', name!), text!]))
  let resolveDone!: () => void
  const promise = new Promise<void>(resolve => { resolveDone = resolve })
  const done = { promise, resolve: resolveDone }
  const host: DrawingHost = {
    tools: { get: () => ({}), register: () => () => {} },
    fs: {
      async resolve(path) {
        const displayPath = resolve(cwd, path)
        return { displayPath, targetKey: displayPath }
      },
      contains: (a, b) => a.targetKey === b.targetKey || b.targetKey.startsWith(a.targetKey + sep),
      async stat({ displayPath }) {
        if (displayPath === join(cwd, 'fixed')) return { type: 'directory' }
        return files.has(displayPath) ? { type: 'file' } : undefined
      },
    },
    subagents: {
      getProvider: name => name === 'spawn',
      resolveMaxDepth: () => 1,
      async startActivation(spec) {
        calls.push(spec)
        return { childId: 'child', result: done.promise }
      },
    },
  }
  return { host, exec, calls, files, done, controller, tool: drawingTool(host) }
}

for (const runtime of ['Workbench', 'HQ Edge']) {
  test(`dispatches once with the live parent and drawing prompt on ${runtime}`, async () => {
    const { host, exec, tool, done } = setup()
    let starts = 0
    host.subagents.startActivation = async spec => {
      starts++
      const input = runtime === 'Workbench' ? spec : spec.request
      assert.equal(input.parent.id, exec.agent.id)
      assert.equal(input.parent, exec.agent)
      assert.equal(input.cwd, cwd)
      assert.equal(input.maxDepth, 1)
      assert.ok(input.prompt[0]?.text.includes(JSON.stringify(join(cwd, 'fixed'))))
      return { childId: 'drawing', result: done.promise }
    }
    assert.equal((await tool.execute(args, exec)).subagentId, 'drawing')
    assert.equal(starts, 1)
    done.resolve()
  })
}

test('starts one child, delivers to parent and releases the reservation on completion', async () => {
  const { tool, exec, calls, done } = setup()
  const value = await tool.execute(args, exec)
  assert.equal(value.status, 'started')
  assert.equal(value.subagentId, 'child')
  assert.equal(value.outputDir, join(cwd, 'candidate'))
  assert.match(value.message, /结束当前轮次.*自动通知/)
  const [call] = calls
  assert.ok(call)
  assert.equal(call.provider, 'spawn')
  assert.equal(call.delivery, 'parent')
  assert.equal(call.request.parent, exec.agent)
  assert.equal(call.request.maxDepth, 1)
  assert.equal(call.signal, exec.signal)
  const prompt = call.request.prompt[0]!.text
  assert.doesNotMatch(prompt, /kicad-schematic-drawing|飞控板/)
  assert.match(prompt, /避免给每个引脚统一加短线和标签/)
  for (const text of [JSON.stringify(join(cwd, 'candidate')), '连续的实体导线', '整页及局部图片', '专业硬件工程师手工绘制', '复核 BOM 和 NC',
    '设计说明', 'BOM 器件清单', '原理图目标网表', '符号库映射（如有）', '核实器件型号、符号及引脚定义', JSON.stringify(join(cwd, 'fixed'))]) {
    assert.ok(prompt.includes(text))
  }
  const retry = await tool.execute(args, exec)
  assert.equal(retry.status, 'in_progress')
  assert.equal(retry.subagentId, value.subagentId)
  await assert.rejects(tool.execute(args, { ...exec, agent: { ...exec.agent, id: 'other' } }), /already in progress/)
  assert.equal(calls.length, 1)
  done.resolve()
  await done.promise
  await tool.execute(args, exec)
  assert.equal(calls.length, 2)
})

test('rejects overlapping, outside, existing and missing paths before starting a child', async () => {
  const { tool, exec, files, calls } = setup()
  for (const outputDir of ['fixed', '../elsewhere', 'fixed/subdir']) {
    await assert.rejects(tool.execute({ ...args, outputDir }, exec), /separate/)
  }
  files.set(join(cwd, 'candidate'), 'existing')
  await assert.rejects(tool.execute(args, exec), /new output/)
  files.delete(join(cwd, 'candidate'))
  for (const inputDir of ['missing', '../outside', 'fixed/bom.csv']) {
    await assert.rejects(tool.execute({ ...args, inputDir }, exec), /separate/)
  }
  assert.equal(calls.length, 0)
})

test('delegates existing design files without parsing or converting them', async () => {
  for (const names of [['物料.xlsx', 'board.net', 'Vendor.kicad_sym'], ['parts.md', '连接关系.txt'], ['board.kicad_sch']]) {
    const { tool, exec, files, calls } = setup()
    files.clear()
    for (const name of names) files.set(join(cwd, 'fixed', name), 'user data')
    const before = new Map(files)
    assert.equal((await tool.execute(args, exec)).status, 'started')
    assert.deepEqual(files, before)
    const prompt = calls[0]!.request.prompt[0]!.text
    assert.doesNotMatch(prompt, /prepare_inputs|fixed-board|TaskParts|README\.md|bom\.csv|target_netlist\.json|task_symbols\.kicad_sym|sym-lib-table/i)
    assert.match(prompt, /只读输入目录/)
    assert.match(prompt, /仅在指定的新输出目录内写入文件/)
  }
})

test('honors native access, cancellation and child depth', async () => {
  const { tool, host, exec, controller, calls } = setup()
  assert.equal(canDelegate(host, exec.agent), true)
  const child = { ...exec.agent, options: { subagentDepth: 1 } }
  await assert.rejects(tool.execute(args, { ...exec, agent: child }), /root agent/)
  host.tools.get = () => undefined
  await assert.rejects(tool.execute(args, exec), /access/)
  controller.abort()
  await assert.rejects(tool.execute(args, exec), { name: 'AbortError' })
  assert.equal(calls.length, 0)
})

test('activation failure does not lock retries', async () => {
  const { tool, host, exec } = setup()
  const start = host.subagents.startActivation
  host.subagents.startActivation = async () => { throw new Error('busy') }
  await assert.rejects(tool.execute(args, exec), /busy/)
  host.subagents.startActivation = start
  await tool.execute(args, exec)
})

test('concurrent retries share a child even if the requested output changes', async () => {
  const { tool, exec, files, calls } = setup()
  const results = await Promise.all([tool.execute(args, exec), tool.execute(args, exec)])
  assert.deepEqual(results.map(r => r.status).sort(), ['in_progress', 'started'])
  files.set(join(cwd, 'candidate'), 'already created')
  assert.equal((await tool.execute(args, exec)).status, 'in_progress')
  const reuse = await tool.execute({ ...args, outputDir: 'candidate2' }, exec)
  assert.equal(reuse.outputDir, join(cwd, 'candidate'))
  assert.equal(calls.length, 1)
})

test('new snapshots in .inputs are not silently dispatched or reported as drawn', async () => {
  const { host, tool, exec, files, calls, done } = setup()
  const stat = host.fs.stat
  host.fs.stat = async (target, signal) => target.displayPath.endsWith('schematic-v1') ||
    target.displayPath.endsWith('schematic-v2') ? { type: 'directory' } : stat(target, signal)
  for (const [path, text] of [...files]) {
    for (const rev of ['v1', 'v2']) files.set(path.replace('fixed', join('.inputs', 'schematic-' + rev)), text)
  }
  const v2 = { inputDir: '.inputs/schematic-v2', outputDir: 'out2' }
  await tool.execute({ inputDir: '.inputs/schematic-v1', outputDir: 'out1' }, exec)
  const result = await tool.execute(v2, exec)
  assert.equal(result.status, 'revision_not_started')
  assert.match(result.message, /未派发、未排队/)
  assert.equal(calls.length, 1)
  done.resolve()
  await done.promise
  assert.equal((await tool.execute(v2, exec)).status, 'started')
})
