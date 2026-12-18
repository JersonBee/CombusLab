// Native browser downloads can bypass request interception. Serve a real,
// loopback-only fixture response; no production database or credentials are used.
import { createServer } from 'node:http'

const server = createServer((request, response) => {
  const url = new URL(request.url, 'http://127.0.0.1:4187')
  if (url.pathname === '/__test_ready') {
    response.writeHead(200)
    return response.end('ready')
  }
  if (url.pathname === '/api/export' && url.searchParams.get('experiment_id') === 'PSI-25:B10:r11' &&
      url.searchParams.get('mode') === 'conditions' && url.searchParams.get('format') === 'csv') {
    response.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="test-conditions.csv"' })
    return response.end('field,value,lower_bound,unit\r\n"oxygen_initial","21",,"%"\r\n"carbon_monoxide_final",,"950","ppm"\r\n')
  }
  response.writeHead(404)
  response.end('Unexpected test-backend request')
})
server.listen(4187, '127.0.0.1')
process.on('SIGTERM', () => server.close())
