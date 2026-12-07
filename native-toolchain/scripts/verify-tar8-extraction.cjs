'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { createRequire } = require('node:module')

const nativeRequire = createRequire(path.resolve(__dirname, '..', 'package.json'))
const tar = nativeRequire('tar')
const tarVersion = nativeRequire('tar/package.json').version
assert.equal(tarVersion, '8.0.2', 'native toolchain must use patched tar@8.0.2')

async function main () {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ryanai-tar8-fixture-'))
  try {
    const source = path.join(root, 'source')
    const local = path.join(root, 'local')
    const streamed = path.join(root, 'streamed')
    const archive = path.join(root, 'fixture.tar')
    await fs.mkdir(source, { recursive: true })
    await fs.mkdir(local, { recursive: true })
    await fs.mkdir(streamed, { recursive: true })
    await fs.writeFile(path.join(source, 'fixture.h'), '/* tar8 fixture */\n')
    await tar.c({ file: archive, cwd: source }, ['fixture.h'])
    await tar.x({ file: archive, cwd: local })
    const archiveBytes = await fs.readFile(archive)
    await tar.x({ input: archiveBytes, cwd: streamed })
    assert.equal(await fs.readFile(path.join(local, 'fixture.h'), 'utf8'), '/* tar8 fixture */\n')
    assert.equal(await fs.readFile(path.join(streamed, 'fixture.h'), 'utf8'), '/* tar8 fixture */\n')
    console.log('tar@8 local-file and in-memory streamed extraction fixtures passed')
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
