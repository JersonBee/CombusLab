// Inspect effective grants only. Never changes schemas, users or policies.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { readSnapshot } from '../Changeme_Nasa/server/db.mjs'

const checks = await readSnapshot(async db => {
  const { rows } = await db.query(`
    SELECT 'reader_is_not_privileged' AS check_name,
      NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolbypassrls) AS passed
      FROM pg_roles WHERE rolname = current_user
    UNION ALL
    SELECT 'reader_cannot_write_synchronized_measurements',
      NOT (has_table_privilege(current_user, 'public.nasa_synchronized', 'INSERT')
        OR has_table_privilege(current_user, 'public.nasa_synchronized', 'UPDATE')
        OR has_table_privilege(current_user, 'public.nasa_synchronized', 'DELETE')
        OR has_table_privilege(current_user, 'public.nasa_synchronized', 'TRUNCATE'))
    UNION ALL
    SELECT 'reader_cannot_write_' || table_name,
      NOT (has_table_privilege(current_user, 'combuslab.' || table_name, 'INSERT')
        OR has_table_privilege(current_user, 'combuslab.' || table_name, 'UPDATE')
        OR has_table_privilege(current_user, 'combuslab.' || table_name, 'DELETE')
        OR has_table_privilege(current_user, 'combuslab.' || table_name, 'TRUNCATE'))
      FROM information_schema.tables WHERE table_schema = 'combuslab'
    UNION ALL
    SELECT role_name || '_cannot_execute_' || p.proname,
      NOT has_function_privilege(role_name, p.oid, 'EXECUTE')
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      CROSS JOIN (VALUES ('anon'), ('authenticated')) roles(role_name)
      WHERE n.nspname = 'public' AND p.proname IN
        ('reserve_chart_assistant_request', 'read_assistant_catalog_cache', 'write_assistant_catalog_cache')
    UNION ALL
    SELECT role_name || '_cannot_access_' || c.relname,
      c.relrowsecurity AND NOT (has_table_privilege(role_name, c.oid, 'SELECT') OR has_table_privilege(role_name, c.oid, 'INSERT')
        OR has_table_privilege(role_name, c.oid, 'UPDATE') OR has_table_privilege(role_name, c.oid, 'DELETE'))
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      CROSS JOIN (VALUES ('anon'), ('authenticated')) roles(role_name)
      WHERE n.nspname = 'combuslab_internal' AND c.relname IN ('chart_assistant_quota', 'assistant_catalog_cache')
    ORDER BY check_name`)
  return rows
})
assert(checks.length >= 12, 'Required database security checks missing')
const report = { checked_at: new Date().toISOString(), scope: 'Read-only effective database grants; no penetration or stress test', checks, passed: checks.every(row => row.passed) }
await mkdir('quality-results', { recursive: true })
await writeFile('quality-results/security-grants.json', JSON.stringify(report, null, 2) + '\n')
console.log(JSON.stringify(report))
assert(report.passed, 'A database security invariant failed')
