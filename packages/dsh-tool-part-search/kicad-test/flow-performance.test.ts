import { ModelCache } from '../src/kicad/service.ts'
import { modelZip } from './model-fixture.ts'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {prepareBatch,downloadFootprint} from '../src/kicad/footprint-download.ts'
import {summarizeFootprint} from '../src/kicad/models.ts'

const legacy='(module "SOD-123" (layer F.Cu) (tedit 0) (fp_line (start -1 0) (end 1 0) (layer F.SilkS) (width 0.15)) (pad "1" smd rect (at -1 0) (size 1 1) (layers F.Cu F.Mask)) (pad "2" smd rect (at 1 0) (size 1 1) (layers F.Cu F.Mask)))'
const footprint='(footprint "SOD-123" (layer "F.Cu") (pad "1" smd rect (at -1 0) (size 1 1) (layers "F.Cu" "F.Mask")) (pad "2" smd rect (at 1 0) (size 1 1) (layers "F.Cu" "F.Mask")))'
test('modern footprints are parsed and obsolete module roots are rejected',()=>{
 const summary=summarizeFootprint(footprint)
 assert.equal(summary.status,'parsed')
 if(summary.status!=='parsed')throw new Error('Expected parsed footprint')
 assert.equal(summary.padCount,2)
 assert.throws(()=>summarizeFootprint(legacy),/Unsupported footprint format/)
})

test('preparation bounds concurrent work, settles failures, and preserves input order',async()=>{
 let active=0,max=0,finished=0
 await assert.rejects(prepareBatch([0,1,2,3,4,5],async n=>{active++;max=Math.max(max,active);await new Promise(r=>setTimeout(r,5));active--;finished++;if(n===2)throw new Error('invalid model');return n}),/FOOTPRINT_BATCH_FAILED/)
 assert.equal(max,4);assert.equal(active,0);assert.equal(finished,6)
 assert.deepEqual(await prepareBatch([3,2,1],async n=>n*2),[6,4,2])
})
test('successful downloads survive another item failing, with bounded cache and no failure caching',async()=>{
 let gets=0
 const fetcher: typeof fetch = async (_, init) => {
  gets++
  if(JSON.parse(String(init?.body)).huaqiu_pn==='bad')throw new Error('network')
  return modelZip('symbol',footprint)
 }
 const signal=new AbortController().signal,options={requestTimeoutMs:1000,maxModelBytes:10000,cache:new ModelCache()}
 await assert.rejects(prepareBatch(['good','bad'],mpn=>downloadFootprint(mpn,options,signal,fetcher)),/network/)
 const after=gets;await downloadFootprint('good',options,signal,fetcher);assert.equal(gets,after)
 await assert.rejects(downloadFootprint('bad',options,signal,fetcher));assert.equal(gets,after+1)
 await assert.rejects(downloadFootprint('good',{...options,maxModelBytes:10},signal,fetcher),/exceeds/)
})
