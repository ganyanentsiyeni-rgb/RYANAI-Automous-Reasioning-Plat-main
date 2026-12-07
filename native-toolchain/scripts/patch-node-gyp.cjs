'use strict'

const fs = require('node:fs')
const path = require('node:path')

const nodeGypManifest = require('node-gyp/package.json')
if (nodeGypManifest.version !== '13.1.0') {
  throw new Error(`expected node-gyp@13.1.0, found ${nodeGypManifest.version}`)
}

const installPath = require.resolve('node-gyp/lib/install.js')
const source = fs.readFileSync(installPath, 'utf8')

const oldImport = "const { Transform, promises: { pipeline } } = require('stream')"
const newImport = "const { Transform, promises: { pipeline }, Readable } = require('stream')"

const oldExtract = [
  '          try {',
  '            const res = await download(gyp, release.tarballUrl)',
  '',
  '            if (res.status !== 200) {',
  '              throw new Error(`${res.status} response downloading ${release.tarballUrl}`)',
  '            }',
  '',
  '            await pipeline(',
  '              res.body,',
  '              // content checksum',
  '              new ShaSum((_, checksum) => {',
  '                const filename = path.basename(release.tarballUrl).trim()',
  '                contentShasums[filename] = checksum',
  "                log.verbose('content checksum', filename, checksum)",
  '              }),',
  '              tar.extract({',
  '                strip: 1,',
  '                cwd: tarExtractDir,',
  '                filter: isValid,',
  '                onwarn',
  '              })',
  '            )',
  '          } catch (err) {'
].join('\n')

const newExtract = [
  '          try {',
  '            const res = await download(gyp, release.tarballUrl)',
  '',
  '            if (res.status !== 200) {',
  '              throw new Error(`${res.status} response downloading ${release.tarballUrl}`)',
  '            }',
  '',
  '            // tar@8 consumes an async iterable rather than acting as a',
  '            // Node.js Writable destination. Preserve checksum verification.',
  '            const checksumStream = Readable.fromWeb(res.body).pipe(',
  '              new ShaSum((_, checksum) => {',
  '                const filename = path.basename(release.tarballUrl).trim()',
  '                contentShasums[filename] = checksum',
  "                log.verbose('content checksum', filename, checksum)",
  '              })',
  '            )',
  '',
  '            await tar.extract({',
  '              input: checksumStream,',
  '              strip: 1,',
  '              cwd: tarExtractDir,',
  '              filter: isValid,',
  '              onwarn',
  '            })',
  '          } catch (err) {'
].join('\n')

if (source.includes(newImport) && source.includes('input: checksumStream')) {
  console.log('node-gyp tar@8 adapter already applied')
  process.exit(0)
}
if (!source.includes(oldImport)) throw new Error('node-gyp stream import did not match expected 13.1.0 source')
if (!source.includes(oldExtract)) throw new Error('node-gyp streamed extraction block did not match expected 13.1.0 source')
const patched = source.replace(oldImport, newImport).replace(oldExtract, newExtract)
if (patched === source || !patched.includes('input: checksumStream')) throw new Error('failed to apply node-gyp tar@8 adapter')
fs.writeFileSync(installPath, patched)
console.log(`Patched ${path.relative(process.cwd(), installPath)} for tar@8 async-iterable extraction`)
