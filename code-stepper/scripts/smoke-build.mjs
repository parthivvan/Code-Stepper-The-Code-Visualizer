import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'

const root = new URL('../dist/', import.meta.url)
const html = await readFile(new URL('index.html', root), 'utf8')
const page = new URL('https://example.invalid/tools/code-stepper/')
const assetLinks = [...html.matchAll(/(?:src|href)="(\.\/assets\/[^"]+)"/g)].map((match) => match[1])
assert(assetLinks.some((asset) => asset.endsWith('.js')), 'Production HTML links to JavaScript')
assert(assetLinks.some((asset) => asset.endsWith('.css')), 'Production HTML links to styles')
assert.match(html, /http-equiv="Content-Security-Policy"/i)
for (const asset of assetLinks) {
  assert(new URL(asset, page).pathname.startsWith(page.pathname), `Asset stays under the deployment subpath: ${asset}`)
  assert((await readFile(new URL(asset, root))).length > 0, `Built asset exists: ${asset}`)
}

const assets = await readdir(new URL('assets/', root))
const worker = assets.find((asset) => /^worker-.+\.js$/.test(asset))
assert(worker, 'The production build includes an execution worker')
assert(assets.some((asset) => /^SourceInspector-.+\.js$/.test(asset)), 'The source inspector is loaded separately')
let response
globalThis.self = { postMessage: (data) => { response = structuredClone(data) } }
await import(new URL(`assets/${worker}`, root))

for (const [language, code] of [
  ['javascript', 'console.log(6 * 7)'],
  ['python', 'print(6 * 7)'],
  ['java', 'class Main { public static void main(String[] args) { System.out.println(6 * 7); } }'],
  ['cpp', 'int main() { std::cout << 6 * 7; }'],
]) {
  self.onmessage({ data: { code, language } })
  assert.equal(response.status, 'done', response.message)
  assert.deepEqual(response.steps.at(-1).output, ['42'])
  assert(response.detail.entries.some((entry) => entry.kind === 'evaluate' && entry.result === '42'))
}
self.onmessage({ data: { code: 'let x =', language: 'javascript' } })
assert.equal(response.status, 'syntax')
assert.equal(response.line, 1)
delete globalThis.self
console.log('Production smoke checks passed for assets and all four languages.')
