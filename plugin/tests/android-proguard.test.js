'use strict'

const assert = require('assert')
const fs = require('fs')
const path = require('path')

const pluginRoot = path.resolve(__dirname, '..')
const proguardFile = 'mparticle-cordova-proguard.pro'
const proguardSrc = 'src/android/' + proguardFile
const escapedFile = proguardFile.replace(/\./g, '\\.')

assert.ok(fs.existsSync(path.join(pluginRoot, proguardSrc)), proguardSrc + ' must exist')

const pluginXml = fs.readFileSync(path.join(pluginRoot, 'plugin.xml'), 'utf8')
  .replace(/<!--[\s\S]*?-->/g, '')
const android = pluginXml.match(/<platform\b[^>]*\bname="android"[^>]*>([\s\S]*?)<\/platform>/)
assert.ok(android, 'plugin.xml must declare <platform name="android">')

const sourceFiles = android[1].match(/<source-file\b[^>]*>/g) || []
const srcRe = new RegExp('\\bsrc=["\']src/android/' + escapedFile + '["\']')
const targetDirRe = /\btarget-dir=["']app["']/
const copiesToApp = sourceFiles.some(function (tag) {
  return srcRe.test(tag) && targetDirRe.test(tag)
})
assert.ok(copiesToApp, 'plugin.xml must copy ' + proguardSrc + ' with <source-file target-dir="app">')

const gradle = fs.readFileSync(path.join(pluginRoot, 'src', 'android', 'cordova.gradle'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, '')
const gradleRefRe = new RegExp('\\bproguardFile\\s+file\\s*\\(\\s*["\']' + escapedFile + '["\']\\s*\\)')
assert.ok(
  gradleRefRe.test(gradle),
  'cordova.gradle must reference ' + proguardFile + ' with proguardFile'
)

console.log('android-proguard.test.js: all checks passed')
