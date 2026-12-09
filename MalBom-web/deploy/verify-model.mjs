import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

const version = 'olkavs-g2pk2-epoch7-v1'
const directory = join(process.argv[2], 'models', version)
const manifest = JSON.parse(await readFile(join(directory, 'model.json'), 'utf8'))
assert.equal(manifest.version, version)
for (const name of ['mouth', 'phones']) {
  const hash = createHash('sha256')
  for await (const bytes of createReadStream(join(directory, name + '.onnx'))) hash.update(bytes)
  assert.equal(hash.digest('hex'), manifest.sha256[name], name + ' model checksum mismatch')
}
