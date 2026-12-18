import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ query: vi.fn(), release: vi.fn(), on: vi.fn(), removeListener: vi.fn() }))
vi.mock('pg', () => ({ default: { Pool: class {
  on() {}
  async connect() { return state }
} } }))
afterEach(() => vi.unstubAllEnvs())

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  state.query.mockReset().mockResolvedValue({ rows: [] })
  for (const name of ['HOST', 'USER', 'PASSWORD', 'CA']) vi.stubEnv('COMBUSLAB_DB_' + name, 'test')
})

it('opens a bounded read-only repeatable snapshot, commits and returns the connection', async () => {
  const { readSnapshot } = await import('../../server/db.mjs')
  const output = await readSnapshot(async client => { await client.query('SELECT 1'); return 42 })
  expect(output).toBe(42)
  expect(state.query.mock.calls.map(call => call[0])).toEqual([
    'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY', "SET LOCAL statement_timeout = '5s'", 'SELECT 1', 'COMMIT',
  ])
  expect(state.release).toHaveBeenCalledWith(false)
  expect(state.removeListener).toHaveBeenCalledWith('error', expect.any(Function))
})

it('rolls back a failed read and discards a connection when rollback fails', async () => {
  const { readSnapshot } = await import('../../server/db.mjs')
  state.query.mockImplementation(async sql => { if (sql === 'ROLLBACK') throw new Error('closed') })
  await expect(readSnapshot(async () => { throw new Error('query failed') })).rejects.toThrow('query failed')
  expect(state.query).toHaveBeenCalledWith('ROLLBACK')
  expect(state.release).toHaveBeenCalledWith(true)
})

it('fails before connecting when backend configuration is incomplete', async () => {
  vi.stubEnv('COMBUSLAB_DB_CA', '')
  const { readSnapshot } = await import('../../server/db.mjs')
  await expect(readSnapshot(vi.fn())).rejects.toThrow('configuration is incomplete')
  expect(state.query).not.toHaveBeenCalled()
})
