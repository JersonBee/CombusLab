import { Readable } from 'node:stream'
import { performance } from 'node:perf_hooks'
import { createAdmission, jsonRequestError, readJsonBody } from '../../generated/assistant-evidence.mjs'
import { ForecastError } from './engine.mjs'
import { loadForecastArtifacts } from './artifacts.mjs'

const origins=()=>['https://combuslab.vercel.app',
  ...(process.env.VERCEL_URL?['https://'+process.env.VERCEL_URL]:[]),
  ...(process.env.NODE_ENV!=='production'?[5173,4173,4185,8787].flatMap(port=>
    [`http://localhost:${port}`,`http://127.0.0.1:${port}`]):[])]

async function reportFailure(error) {
  console.error('Forecast artifact read failed',error?.code??error?.name)
  try {
    const { reportReadFailure }=await import('../../monitoring.mjs')
    await reportReadFailure(error,'forecast')
  } catch { console.error('Could not report forecast artifact failure') }
}

export function createForecastHandler({load=loadForecastArtifacts,admit=createAdmission(60,2),
  report=reportFailure,allowedOrigins=origins,loadTimeoutMs=8000}={}) {
  let loading=null,loaded=false
  const getEngine=()=>{
    if(!loading) loading=Promise.resolve().then(load).then(engine=>{loaded=true;return engine})
      .catch(error=>{loading=null;loaded=false;throw error})
    return loading
  }
  return async function handleForecast(request,response) {
    const started=performance.now()
    let modelCache
    const send=(status,body)=>{
      response.writeHead(status,{'Content-Type':'application/json; charset=utf-8',
        'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
        'Server-Timing':`forecast;dur=${(performance.now()-started).toFixed(3)}`,
        ...(modelCache?{'X-CombusLab-Model-Cache':modelCache}:{})})
      response.end(JSON.stringify(body))
    }
    const error=(status,code,message)=>send(status,{error:{code,message}})
    if(!['GET','POST'].includes(request.method)) {
      response.setHeader('Allow','GET, POST')
      return error(405,'METHOD_NOT_ALLOWED','Use GET for available trials or POST to generate a forecast.')
    }
    if(new URL(request.url,'http://localhost').search) return error(400,'INVALID_REQUEST','Forecast parameters belong in the JSON request body.')
    const headers=new Headers(Object.entries(request.headers??{}).flatMap(([name,value])=>typeof value==='string'?[[name,value]]:[]))
    if(request.method==='GET') headers.set('content-type','application/json')
    const invalid=jsonRequestError(headers,allowedOrigins(),true)
    if(invalid) return error(invalid,'REQUEST_REJECTED','Use an allowed origin and a bounded application/json request.')
    const release=admit()
    if(!release) {
      response.setHeader('Retry-After','5')
      return error(429,'FORECAST_BUSY','Forecast capacity is busy. Retry shortly.')
    }
    let timer
    try {
      let input
      if(request.method==='POST') {
        try { input=await readJsonBody(Readable.toWeb(request)) }
        catch(problem) {return error([408,413].includes(problem?.status)?problem.status:400,
          'INVALID_REQUEST','Send a complete JSON selection of at most 8 KiB.')}
      }
      let engine
      const cacheState=loaded?'warm':'cold'
      try {
        engine=await Promise.race([getEngine(),new Promise((_,reject)=>{
          timer=setTimeout(()=>reject(new ForecastError('MODEL_LOAD_TIMEOUT','The verified model took too long to load.',504)),loadTimeoutMs)
        })])
      } catch(problem) {
        await report(problem)
        return problem instanceof ForecastError?error(problem.status,problem.code,problem.message):
          error(503,'MODEL_UNAVAILABLE','A verified forecast model is temporarily unavailable. Retry shortly.')
      }
      modelCache=cacheState
      if(request.method==='GET') return send(200,{...engine.options(),evaluation:engine.evaluation(),verification:engine.verification})
      try { return send(200,engine.generate(input)) }
      catch(problem) {
        if(problem instanceof ForecastError) return error(problem.status,problem.code,problem.message)
        await report(problem)
        return error(503,'FORECAST_FAILED','The forecast could not be verified. Retry shortly.')
      }
    } finally {clearTimeout(timer);release()}
  }
}

export const handleForecast=createForecastHandler()
