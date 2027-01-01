import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { createVerification } from './application/agent/verification.ts'
import { createRunLogHistory } from './domain/run/logs.ts'
import { agentFeaturePolicy } from './domain/agent/features.ts'
import { createNetworkInspector } from './adapters/devtools/network.ts'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCompare, exportFrame } from './adapters/orca/figma.ts'
import type { ManagedRun } from './application/run/ports.ts'
import type { OrcaAPI } from './orca-ambient.ts'
import type { AgentActivityEvent } from './application/agent/ports.ts'

for (const agent of ['Pi','Codex','Claude Code'] as const) test(`${agent}: verify once and pin automatic feedback to one terminal and session`, async () => {
  const history = createRunLogHistory('test')
  history.add('Exception: old')
  const refresh = {historyId:'test',operationId:'one',generation:1,boundaryId:1,mode:'reload'}
  const run = {workspaceId:'ws',history,lastRefresh:()=>refresh,captureScreenshot:async()=>({path:'test.png'})} as unknown as ManagedRun
  const event = {workspaceId:'ws',terminalId:'t',sessionId:'s',state:'done',outcome:'success'} as AgentActivityEvent
  const flags = agentFeaturePolicy({})
  const sent: string[] = []
  const verify = createVerification({delay:1,features:async()=>flags,current:r=>r===run,changed:()=>{},agents:{
    list:async()=>({workspaceId:'ws',status:'ready',generation:1,error:null,agents:[{id:'t:s',sessionId:'s',state:'done',label:agent,agent,canSend:true}]}),
    send:async(_,id,text)=>{assert.equal(id,'t:s'); sent.push(text); return {accepted:true}}
  }})
  history.add('Exception: old'); history.add('A RenderFlex overflowed by 8 pixels.\nsecret')
  for (const owner of [null,{...event,sessionId:'wrong'},event,event]) { verify.schedule(run,owner); await sleep(12) }
  assert.equal(verify.image(run)?.path,'test.png'); assert.equal(sent.length,1)
  assert.match(sent[0],/1 new error group.*overflow/); assert.doesNotMatch(sent[0],/secret/)
  flags.agentScreenshots=false; flags.agentAutomaticErrorFeedback=false; history.add('Exception: unexpected')
  verify.schedule(run,event); await sleep(12); assert.equal(verify.image(run),undefined); assert.equal(sent.length,1)
  flags.agentAutomaticErrorFeedback=true; verify.schedule(run,event); verify.dispose(); await sleep(12); assert.equal(sent.length,1)
})

test('VM HTTP capture restores only its own flag and does not export raw data', async () => {
  const toggles:string[]=[]
  const network = createNetworkInspector(()=> 'local',async()=>true,async()=>({
    close(){}, listen:async()=>()=>{}, async call(method, params){
      if (method==='getVM') return {isolates:[{id:'ui'}]}
      if (method==='getIsolate') return {extensionRPCs:['ext.dart.io.getHttpProfile']}
      if (method.endsWith('TimelineLogging')) { if (params?.enabled) toggles.push(String(params.enabled)); return {enabled:false} }
      if (method.endsWith('Request')) return {responseBody:[...Buffer.from('{"name":"private","test@example.com":1}')]}
      return {requests:[{method:'GET',id:'1',uri:'https://example.org/users/test@example.com?token=private',response:{headers:{'content-type':['application/json'],cookie:['private']},contentLength:41,statusCode:200}}]}
    }
  }))
  const reply=await network.read(); await network.dispose()
  assert.equal(reply.status,'observed'); assert.deepEqual(toggles,['true','false'])
  assert.match(JSON.stringify(reply),/"name":"string"/); assert.doesNotMatch(JSON.stringify(reply),/private|test@|cookie/)
})

test('Figma requests inline setup before opening an editor; capture requires the current package and Run', async t => {
  const path = await mkdtemp(join(tmpdir(), 'figma-open-'))
  t.after(() => rm(path, {recursive:true, force:true}))
  const calls: string[] = []
  let value: string | null = null
  const orca = {host:{call:async (method:string) => {
    calls.push(method)
    return method === 'secrets.protection' ? {status:'os-keyring'} : {value}
  }}} as unknown as OrcaAPI
  const marker = 'a'.repeat(64)
  let run: ManagedRun | null = null
  const compare = createCompare(orca, {
    workspace:async()=>({id:'ws',path,workspaceRoot:path}), marker:()=>marker, run:()=>run,
    allowed:async()=>true, widget:()=>undefined, send:async()=>({accepted:false})
  })
  assert.deepEqual(await compare.open('ws'), {message:null, tokenState:'missing', running:false})
  assert.ok(!calls.includes('editor.open'))
  assert.equal((await compare.request({action:'context',marker})).tokenState,'missing')
  value = 'fixture'
  assert.deepEqual(await compare.open('ws'), {message:null, tokenState:'saved', running:false})
  assert.ok(calls.includes('editor.open'))
  await assert.rejects(compare.request({action:'context',marker:'other'}))
  run = {workspaceId:'ws',started:true, history:{id:'next'}} as unknown as ManagedRun
  await assert.rejects(compare.request({action:'capture',marker,runId:'previous',url:'test'}), /Start a Flutter Run/)
})

test('Figma uses keyring, refuses unexpected CDN and never forwards API credentials', async()=>{
  const url = 'https://www.figma.com/design/abc/App?node-id=1-2'
  const host = {call:async(method:string)=>method==='secrets.protection'?{status:'os-keyring'}:{value:'fixture'}} as OrcaAPI['host']
  let calls=0
  const result=await exportFrame(url,host,async (address,credential)=>{
    calls++
    if (address.startsWith('https://api.figma.com/')) { assert.equal(credential,'fixture'); return Buffer.from(JSON.stringify({images:{'1:2':'https://figma-alpha-api.s3.us-west-2.amazonaws.com/demo'}})) }
    assert.equal(credential,undefined)
    return Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')
  })
  assert.equal(calls,2); assert.equal(result.url,url)
  await assert.rejects(exportFrame(url,host,async()=>Buffer.from('{"images":{"1:2":"https://invalid.example/file"}}')),/export failed/)
  await assert.rejects(exportFrame(url,{call:async()=>({status:'unavailable'})} as OrcaAPI['host']),/storage unavailable/)
})
