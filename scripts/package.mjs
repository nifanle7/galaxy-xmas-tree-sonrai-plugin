#!/usr/bin/env node
// 确定性打包插件 zip：相同内容 → 相同 sha256（供 Release 与官方索引校验）。
// 用法：node scripts/package.mjs [输出目录]
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { makeZip } from './lib/deterministic-zip.mjs'

const outDir = process.argv[2] || '.'
fs.mkdirSync(outDir, { recursive: true })
const m = JSON.parse(fs.readFileSync('manifest.json', 'utf8'))
const files = []
for (const f of fs.readdirSync('.')) {
  if (f === 'manifest.json' || f === 'entry.js' || f === 'style.css') files.push({ name: f, data: fs.readFileSync(f) })
  else if (f === 'assets' && fs.statSync(f).isDirectory()) {
    for (const a of fs.readdirSync(f, { recursive: true })) {
      const p = path.join(f, a)
      if (fs.statSync(p).isFile()) files.push({ name: 'assets/' + a.split(path.sep).join('/'), data: fs.readFileSync(p) })
    }
  }
}
const zip = makeZip(files)
const out = path.join(outDir, `${m.id}-${m.version}.zip`)
fs.writeFileSync(out, zip)
console.log(`${out} ${crypto.createHash('sha256').update(zip).digest('hex')}`)
