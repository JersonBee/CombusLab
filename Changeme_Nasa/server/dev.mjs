import { createServer } from 'node:http'
import { handleRequest } from './router.mjs'
import { handleForecast } from './modules/forecast/http.mjs'

createServer((request, response) => new URL(request.url, 'http://localhost').pathname === '/api/forecast'
  ? handleForecast(request, response) : handleRequest(request, response))
  .listen(8787, '127.0.0.1', () => console.log('CombusLab API on http://127.0.0.1:8787'))
