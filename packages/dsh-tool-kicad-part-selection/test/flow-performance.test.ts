import {test} from 'node:test'
import assert from 'node:assert/strict'
import {prepareBatch,downloadFootprint} from '../src/footprint-download.ts'
import {summarizeFootprint} from '../src/models.ts'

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
 const fetcher=(async(url:any,init:any)=>{
  gets++;if(String(url).endsWith('.kicad_mod'))return new Response(footprint)
  const mpn=JSON.parse(init.body).mpn;if(mpn==='bad')throw new Error('network')
  return Response.json({code:200000,result:{mpn,cadUrlList:[{type:'footprint',fileUrl:'https://example.test/model.kicad_mod'}]}})
 }) as typeof fetch
 const signal=new AbortController().signal,options={requestTimeoutMs:1000,maxModelBytes:10000}
 await assert.rejects(prepareBatch(['good','bad'],mpn=>downloadFootprint('7189',mpn,options,signal,fetcher)),/network/)
 const after=gets;await downloadFootprint('7189','good',options,signal,fetcher);assert.equal(gets,after)
 await assert.rejects(downloadFootprint('7189','bad',options,signal,fetcher));assert.equal(gets,after+1)
 await assert.rejects(downloadFootprint('7189','good',{...options,maxModelBytes:10},signal,fetcher),/exceeds/)
})
