import { downloadModels } from './eda-model-download.ts'
import type { ModelFetchOptions } from './models.ts'
import { localModel } from './local-model.ts'

export async function downloadFootprint(pn: string, options: ModelFetchOptions, signal: AbortSignal, fetcher: typeof fetch) {
  const bundle = await downloadModels(pn, options, signal, fetcher)
  const { text, step } = localModel(pn, bundle)
  return { raw: text, sourceUrl: bundle.files.footprint, step }
}

/** Settle the entire batch before returning; callers must not write during prepare. */
export async function prepareBatch<T,R>(items:T[],prepare:(item:T)=>Promise<R>):Promise<R[]>{
 const results:R[]=new Array(items.length),failures:{index:number;message:string}[]=[];let cursor=0
 await Promise.all(Array.from({length:Math.min(4,items.length)},async()=>{
  while(cursor<items.length){const index=cursor++;try{results[index]=await prepare(items[index]!)}catch(error){failures.push({index,message:(error instanceof Error?error.message:String(error)).slice(0,400)})}}
 }))
 if(failures.length)throw new Error(JSON.stringify({code:'FOOTPRINT_BATCH_FAILED',failures:failures.sort((a,b)=>a.index-b.index),written:false,nextAction:'Correct failed assignment indexes. Format/pin errors need correction, not unchanged retries.'}))
 return results
}

const projectWrites=new Map<string,Promise<void>>()
/** Parallel preparation is safe; project library table updates are serialized. */
export async function writeProject<T>(path:string,signal:AbortSignal,write:()=>Promise<T>):Promise<T>{
 const key=process.platform==='win32'?path.toLowerCase():path,previous=projectWrites.get(key)??Promise.resolve()
 let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve}),tail=previous.then(()=>gate)
 projectWrites.set(key,tail)
 try{await previous;signal.throwIfAborted();return await write()}finally{release();if(projectWrites.get(key)===tail)projectWrites.delete(key)}
}
