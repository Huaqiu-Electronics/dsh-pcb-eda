/**
 * The right-column handoff: address grammar and the best-effort open.
 *
 * The grammar is restated from `@deepseek-ai/dsh-util-workspace-path` because a
 * client bundle may only `require` platform modules; these cases are the
 * contract that keeps the copy honest (`parseFileAddress` on the Host side must
 * read back exactly what the card wrote).
 */
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {openPreviewInSidebar,sessionFileAddress,type PreviewTabHost} from '../src/client/preview-tab.ts'

const session='3f9c0c62-0d47-4c0e-9b1d-2a8a5f6f1e11'

test('a workspace path becomes one session-scoped segment per path segment',()=>{
 assert.equal(sessionFileAddress(session,'designs/one_resistor_test/previews/abc/page-1.png'),
  `dsh-resource://file/session/${session}/designs/one_resistor_test/previews/abc/page-1.png`)
 // Windows spellings arrive from the Host: backslashes normalize, and a drive
 // letter keeps its colon literal rather than %3A.
 assert.equal(sessionFileAddress(session,'designs\\one_resistor_test\\previews\\abc\\page-1.png'),
  `dsh-resource://file/session/${session}/designs/one_resistor_test/previews/abc/page-1.png`)
 assert.equal(sessionFileAddress(session,'C:/Users/yihuo/designs/x/page-1.png'),
  `dsh-resource://file/session/${session}/C:/Users/yihuo/designs/x/page-1.png`)
})

test('leading dot-segments are dropped and reserved characters survive',()=>{
 assert.equal(sessionFileAddress(session,'././designs/x.png'),`dsh-resource://file/session/${session}/designs/x.png`)
 // `#` and `%` would otherwise start a fragment or escape half a segment.
 assert.equal(sessionFileAddress(session,'designs/a#b%20c.png'),`dsh-resource://file/session/${session}/designs/a%23b%2520c.png`)
 assert.equal(sessionFileAddress(session,'designs/原理图.png'),`dsh-resource://file/session/${session}/designs/%E5%8E%9F%E7%90%86%E5%9B%BE.png`)
})

test('opening asks for the file address and reports success',()=>{
 const seen:string[]=[]
 const host:PreviewTabHost={openResource:address=>{seen.push(address)}}
 assert.equal(openPreviewInSidebar(host,session,'designs/x/page-1.png'),true)
 assert.deepEqual(seen,[`dsh-resource://file/session/${session}/designs/x/page-1.png`])
})

test('a host that cannot open a tab leaves the caller its fallback',()=>{
 const refusing:PreviewTabHost={openResource:()=>{throw new Error('请先打开该会话。')}}
 assert.equal(openPreviewInSidebar(refusing,session,'designs/x/page-1.png'),false)
 assert.equal(openPreviewInSidebar(undefined,session,'designs/x/page-1.png'),false)
 assert.equal(openPreviewInSidebar({openResource:()=>{}},session,undefined),false)
 assert.equal(openPreviewInSidebar({openResource:()=>{}},session,''),false)
})
