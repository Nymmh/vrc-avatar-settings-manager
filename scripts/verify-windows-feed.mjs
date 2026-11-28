import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import yaml from 'js-yaml'

const [feedPath, installersDirectory] = process.argv.slice(2)
const feed = yaml.load(await readFile(feedPath, 'utf8'))
const installers = feed.files.filter((file) => new URL(file.url).pathname.endsWith('.exe'))
assert.ok(installers.length > 0, 'Windows update feed has no installer')

for (const installer of installers) {
  const name = decodeURIComponent(path.posix.basename(new URL(installer.url).pathname))
  assert.equal(path.basename(name), name, 'Expected a release asset filename')

  const filePath = path.join(installersDirectory, name)
  assert.equal((await stat(filePath)).size, installer.size, `Size mismatch for ${name}`)

  const hash = createHash('sha512')
  for await (const chunk of createReadStream(filePath)) hash.update(chunk)

  assert.equal(hash.digest('base64'), installer.sha512, `SHA-512 mismatch for ${name}`)
  console.log(`Verified ${name} for update ${feed.version}`)
}
