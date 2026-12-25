'use strict'

const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')

const hook = require('../scripts/ios-spm-hook.js')

const REPO_ROOT = path.resolve(__dirname, '../..')
const HOOK_PATHS = [
  path.join(REPO_ROOT, 'plugin', 'scripts', 'ios-spm-hook.js'),
  path.join(REPO_ROOT, 'Kits', 'Rokt', 'scripts', 'ios-spm-hook.js'),
  path.join(REPO_ROOT, 'Kits', 'RoktPaymentExtension', 'scripts', 'ios-spm-hook.js')
]

function makeTempDir () {
  return fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'ios-spm-hook-test-'))
}

function testInstallAndUninstall () {
  const tmpDir = makeTempDir()
  try {
    const id = '@mparticle/cordova-sdk'
    const safe = 'mparticle-cordova-sdk'
    const packages = path.join(tmpDir, 'platforms', 'ios', 'packages')
    const pluginManifest = path.join(packages, id, 'Package.swift')
    const rootManifest = path.join(packages, 'cordova-ios-plugins', 'Package.swift')

    fs.mkdirSync(path.dirname(pluginManifest), { recursive: true })
    fs.mkdirSync(path.dirname(rootManifest), { recursive: true })

    const originalPlugin = `let package = Package(name: "${id}", products: [.library(name: "${id}", targets: ["MParticleCordova"])])\n`
    const originalRoot = `package.dependencies.append(.package(name: "${id}", path: "../${id}"))\n` +
      `package.targets.first?.dependencies.append(.product(name: "${id}", package: "${id}"))\n`

    fs.writeFileSync(pluginManifest, originalPlugin, 'utf8')
    fs.writeFileSync(rootManifest, originalRoot, 'utf8')

    const opts = { projectRoot: tmpDir, plugin: { id } }
    hook({ hook: 'after_plugin_install', opts })

    assert.strictEqual(
      fs.readFileSync(pluginManifest, 'utf8'),
      `let package = Package(name: "${id}", products: [.library(name: "${safe}", targets: ["MParticleCordova"])])\n`
    )
    assert.strictEqual(
      fs.readFileSync(rootManifest, 'utf8'),
      `package.dependencies.append(.package(name: "${id}", path: "../${id}"))\n` +
      `package.targets.first?.dependencies.append(.product(name: "${safe}", package: "${id}"))\n`
    )

    hook({ hook: 'before_plugin_uninstall', opts })

    assert.strictEqual(fs.readFileSync(pluginManifest, 'utf8'), originalPlugin)
    assert.strictEqual(fs.readFileSync(rootManifest, 'utf8'), originalRoot)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
}

function testMissingManifestNoOp () {
  const tmpDir = makeTempDir()
  try {
    const id = '@mparticle/cordova-sdk'
    const rootManifest = path.join(tmpDir, 'platforms', 'ios', 'packages', 'cordova-ios-plugins', 'Package.swift')
    fs.mkdirSync(path.dirname(rootManifest), { recursive: true })
    const originalRoot = `package.targets.first?.dependencies.append(.product(name: "${id}", package: "${id}"))\n`
    fs.writeFileSync(rootManifest, originalRoot, 'utf8')

    hook({ hook: 'after_plugin_install', opts: { projectRoot: tmpDir, plugin: { id } } })
    assert.strictEqual(fs.readFileSync(rootManifest, 'utf8'), originalRoot)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
}

function testCopiesIdentical () {
  const expected = fs.readFileSync(HOOK_PATHS[0], 'utf8')
  for (const copyPath of HOOK_PATHS.slice(1)) {
    assert.strictEqual(fs.readFileSync(copyPath, 'utf8'), expected, `${copyPath} differs from plugin copy`)
  }
}

testInstallAndUninstall()
testMissingManifestNoOp()
testCopiesIdentical()
console.log('ios-spm-hook.test.js: all checks passed')
