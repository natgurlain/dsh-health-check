import { readdirSync, readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

const source = (name: string): string => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8')

function dictionaries(): Record<'en' | 'zh', Record<string, string>> {
  let found: Record<'en' | 'zh', Record<string, string>> | undefined
  const window = { __ModuleLoader__: { load: ({ factory }: { factory: (require: () => unknown) => { dictionaries: typeof found } }) => { found = factory(() => ({})).dictionaries } } }
  new Function('window', source('client.js'))(window)
  return found!
}

test('every sentence the plugin can send has words in both languages, with the same values', () => {
  const { en, zh } = dictionaries()
  const sent = readdirSync(new URL('../src/', import.meta.url)).filter((name) => name.endsWith('.ts'))
    .flatMap((name) => [...source(name).matchAll(/'((?:models|plugins|hosts|browser)\.[A-Za-z.]+)'/gu)].map((match) => match[1]!))
  expect(sent.length).toBeGreaterThan(50)
  expect(sent.filter((key) => en[key] === undefined)).toEqual([])
  expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort())
  const values = (text: string): string[] => [...new Set(text.match(/\{\d\}/gu) ?? [])].sort()
  for (const [key, text] of Object.entries(en)) if (!key.endsWith('.one')) expect([key, values(zh[key]!)]).toEqual([key, values(text)])
  for (const cause of source('causes.ts').matchAll(/^ {2}'?([a-z-]+)'?: (?:'@|undefined)/gmu)) expect(en[`cause.fix.${cause[1]}`]).toBeDefined()
})
