import { defineConfig, mergeConfig } from 'vite'
import base from '../vite.config.ts'

export default defineConfig(async env => mergeConfig(
  typeof base === 'function' ? await base(env) : base,
  { preview: { proxy: { '/api': 'http://127.0.0.1:4187' } } },
))
