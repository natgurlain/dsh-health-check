import { expect, test } from 'vitest'
import { checkPlugins, LoggedErrors } from '../src/plugins.ts'
import type { EntryLike } from '../src/types.ts'
import { loader, running, services } from './support.ts'

const packages = { packageOf: (name: string) => name.startsWith('gone') ? undefined : { name, version: '1.0.0', dir: `/profile/node_modules/${name}` } }
const entry = (name: string, fiber?: EntryLike['fiber'], options: Partial<EntryLike['options']> = {}): EntryLike => ({ ...running(name), options: { id: name, name, ...options }, fiber: fiber as never })

test('each plugin with its version and why it did not load', async () => {
  const errors = new LoggedErrors()
  let follow: ((message: { type: string; args: unknown[] }) => void) | undefined
  let stopped = false
  errors.follow({
    buffer: [
      { type: 'warn', args: [new Error('/profile/node_modules/silent/x')] },
      { type: 'error', args: [Object.assign(new Error('Cannot find package \'gone\''), { specifier: 'gone' })] },
    ],
    exporter: ({ export: send }) => { follow = send; return () => { stopped = true } },
  })
  follow?.({ type: 'error', args: [new Error('Cannot find package \'left\' imported from /profile/node_modules/broken/lib/index.js with token=abc123')] })

  const broken = new Error('boom')
  const { items, notes } = await checkPlugins(services({
    pluginPackages: packages,
    loader: loader(
      running('good'), entry('broken'), entry('gone'), entry('silent'),
      entry('crash', { state: 3, await: async () => { throw broken } }),
      entry('settings', { state: 3, await: async () => { throw Object.assign(new Error('invalid config: port'), { issues: [] }) } }),
      entry('waits', { state: 0, inject: { tools: {}, absent: {} }, ctx: { get: (name) => name === 'tools' ? {} : undefined } }),
      { ...entry('off'), disabled: true },
      running('@deepseek-ai/dsh-fine'), { ...entry('@deepseek-ai/dsh-unused'), disabled: true }, entry('@deepseek-ai/dsh-broken'),
      { ...running('a-group'), options: { name: 'group', group: true } }, running('cordis:include'),
    ),
  }), errors)
  const by = Object.fromEntries(items.map((item) => [item.id, item]))
  expect(by.good).toMatchObject({ status: 'ok', version: '1.0.0', detail: [['plugins.loaded']] })
  expect(by.broken).toMatchObject({ status: 'fail', detail: [['plugins.notLoaded']], error: expect.stringMatching(/Cannot find package 'left'.*token=\[hidden\]$/u) })
  expect(by.gone).toMatchObject({ status: 'fail', detail: [['plugins.notFound']], fix: ['plugins.fix.notFound'] })
  expect(by.silent).toMatchObject({ status: 'fail', detail: [['plugins.notLoaded'], ['plugins.noText']] })
  expect(by.crash).toMatchObject({ status: 'fail', detail: [['plugins.crashed']], error: 'boom' })
  expect(by.settings).toMatchObject({ status: 'fail', detail: [['plugins.badSettings']] })
  expect(by.waits).toMatchObject({ status: 'warn', detail: [['plugins.waitingFor', 'absent']] })
  expect(by.off).toMatchObject({ status: 'off' })
  expect(by['@deepseek-ai/dsh-broken']).toMatchObject({ status: 'fail' })
  expect(Object.keys(by)).not.toContain('@deepseek-ai/dsh-fine')
  expect(Object.keys(by)).not.toContain('group')
  expect(Object.keys(by).some((name) => name.startsWith('cordis'))).toBe(false)
  expect(notes).toEqual([['plugins.own', 1, 2]])
  expect(items.map(({ status }) => status)).toEqual([...items.map(({ status }) => status)].sort((a, b) => ['fail', 'warn', 'ok', 'off'].indexOf(a) - ['fail', 'warn', 'ok', 'off'].indexOf(b)))
  expect(stopped).toBe(false)
})

test('a plugin DSH did not load because of its version, and one that is installed but off', async () => {
  const { items } = await checkPlugins(services({
    pluginPackages: packages,
    loader: loader({ ...entry('later'), disabled: true }),
    pluginManager: { listBundles: async () => [
      { name: 'later', version: '3.0.0', enabled: true, installed: true, error: { code: 'incompatible-version', incompatible: [{ name: 'later', version: '3.0.0', runtimeVersion: '0.2.3', requirements: { 'engines.dsh': '>=9' } }] } },
      { name: 'idle', version: '1.1.0', enabled: false, installed: true },
      { name: '@deepseek-ai/dsh-optional', enabled: false, installed: false, error: { code: 'not-bundle' } },
    ] },
  }), new LoggedErrors())
  expect(items).toMatchObject([
    { id: 'later', status: 'fail', version: '3.0.0', detail: [['plugins.incompatibleWith', '>=9', '0.2.3']], fix: ['plugins.fix.incompatible'] },
    { id: 'idle', status: 'off', version: '1.1.0' },
  ])
})
