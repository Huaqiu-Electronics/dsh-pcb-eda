/**
 * The right-column handoff: address grammar, the best-effort open, and the two
 * guards that keep an auto-open from turning into a replay side effect.
 *
 * The grammar is restated from `@deepseek-ai/dsh-util-workspace-path` because a
 * client bundle may only `require` platform modules; these cases are the
 * contract that keeps the copy honest (`parseFileAddress` on the Host side must
 * read back exactly what the card wrote).
 */
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {
  deliveryKey,isFreshDelivery,openDocumentInSidebar,sessionFileAddress,type DocumentTabHost,
} from '../src/client/canvas-tab.ts'

const session='3f9c0c62-0d47-4c0e-9b1d-2a8a5f6f1e11'

test('a workspace path becomes one session-scoped segment per path segment',()=>{
 assert.equal(sessionFileAddress(session,'designs/one_resistor_test/one_resistor_test.kicad_sch'),
  `dsh-resource://file/session/${session}/designs/one_resistor_test/one_resistor_test.kicad_sch`)
 // Windows spellings arrive from the Host: backslashes normalize, and a drive
 // letter keeps its colon literal rather than %3A.
 assert.equal(sessionFileAddress(session,'designs\\one_resistor_test\\one_resistor_test.kicad_sch'),
  `dsh-resource://file/session/${session}/designs/one_resistor_test/one_resistor_test.kicad_sch`)
 assert.equal(sessionFileAddress(session,'C:/Users/yihuo/designs/x/x.kicad_sch'),
  `dsh-resource://file/session/${session}/C:/Users/yihuo/designs/x/x.kicad_sch`)
})

test('leading dot-segments are dropped and reserved characters survive',()=>{
 assert.equal(sessionFileAddress(session,'././designs/x.kicad_sch'),`dsh-resource://file/session/${session}/designs/x.kicad_sch`)
 // `#` and `%` would otherwise start a fragment or escape half a segment.
 assert.equal(sessionFileAddress(session,'designs/a#b%20c.kicad_sch'),`dsh-resource://file/session/${session}/designs/a%23b%2520c.kicad_sch`)
 assert.equal(sessionFileAddress(session,'designs/原理图.kicad_sch'),`dsh-resource://file/session/${session}/designs/%E5%8E%9F%E7%90%86%E5%9B%BE.kicad_sch`)
})

test('opening asks for the file address and reports success',()=>{
 const seen:string[]=[]
 const host:DocumentTabHost={openResource:address=>{seen.push(address)}}
 assert.equal(openDocumentInSidebar(host,session,'designs/x/x.kicad_sch'),true)
 assert.deepEqual(seen,[`dsh-resource://file/session/${session}/designs/x/x.kicad_sch`])
})

test('a host that cannot open a tab leaves the caller its fallback',()=>{
 const refusing:DocumentTabHost={openResource:()=>{throw new Error('请先打开该会话。')}}
 assert.equal(openDocumentInSidebar(refusing,session,'designs/x/x.kicad_sch'),false)
 assert.equal(openDocumentInSidebar(undefined,session,'designs/x/x.kicad_sch'),false)
 assert.equal(openDocumentInSidebar({openResource:()=>{}},session,undefined),false)
 assert.equal(openDocumentInSidebar({openResource:()=>{}},session,''),false)
})

test('only a Turn that ended after this page started counts as a fresh delivery',()=>{
 const pageEpoch=1_000_000
 // The delivery that just arrived ends at or after the page clock.
 assert.equal(isFreshDelivery(pageEpoch+1,pageEpoch),true)
 assert.equal(isFreshDelivery(pageEpoch,pageEpoch),true)
 // Everything already in the transcript ended before it — a reload, a session
 // opened later, the same session opened tomorrow.
 assert.equal(isFreshDelivery(pageEpoch-1,pageEpoch),false)
 // A snapshot without timing cannot prove freshness, so it must not open.
 assert.equal(isFreshDelivery(undefined,pageEpoch),false)
 assert.equal(isFreshDelivery(Number.NaN,pageEpoch),false)
})

test('a repeated delivery of the same design is a new key and opens again',()=>{
 assert.equal(deliveryKey(session,'designs/x/x.kicad_sch',7),deliveryKey(session,'designs/x/x.kicad_sch',7))
 assert.notEqual(deliveryKey(session,'designs/x/x.kicad_sch',7),deliveryKey(session,'designs/x/x.kicad_sch',8))
 assert.notEqual(deliveryKey(session,'designs/x/x.kicad_sch',7),deliveryKey('other','designs/x/x.kicad_sch',7))
 // A payload without a snapshot time still keys deterministically.
 assert.equal(deliveryKey(session,'designs/x/x.kicad_sch',undefined),deliveryKey(session,'designs/x/x.kicad_sch',undefined))
})
