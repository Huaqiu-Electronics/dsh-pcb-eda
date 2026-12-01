// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { scan, type WorkspaceModels } from '../src/Mechanical'

function workspace(tree:Record<string,string[]>):WorkspaceModels {
  return {readBytes:vi.fn(),list:async (_session,path)=>{
    const entries=tree[path]
    if(!entries)return {ok:false,error:{code:'workspace-file/not-found'}}
    return {ok:true,value:{truncated:false,entries:entries.map(name=>({
      name:name.replace(/\/$/,''),type:name.endsWith('/')?'directory':'file',
    }))}}
  }}
}
const signal=new AbortController().signal

it.each(['mechanical','Mechnical'])('finds nested %s and keeps relative model paths',async name=>{
  const path='designs/gdspider/'+name
  const fs=workspace({'.':['mechanical/','designs/','exports/'],'mechanical':[],
    'designs':['gdspider/'],'designs/gdspider':[name+'/'],[path]:['case/'],
    [path+'/case']:['lid.STL'],'exports':['a.obj']})
  const result=await scan(fs,'s',undefined,signal)
  expect(result.folder).toBe(path)
  expect(result.models.map(m=>[m.name,m.path])).toEqual([['case/lid.STL',path+'/case/lid.STL']])
  expect(result.folders).toEqual([path,'exports','mechanical'])
})

it('prefers a folder with STL to an OBJ-only folder when named folders have no models',async ()=>{
  const fs=workspace({'.':['mechanical/','render/','delivery/'],'mechanical':[],
    render:['texture.obj'],delivery:['print/'],'delivery/print':['shell.StL']})
  expect((await scan(fs,'s',undefined,signal)).folder).toBe('delivery/print')
  expect((await scan(fs,'s','render',signal)).models.map(m=>m.name)).toEqual(['texture.obj'])
})
