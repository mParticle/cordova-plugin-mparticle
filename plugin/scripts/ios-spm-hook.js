// Swift 6.4 (Xcode 27.3) refuses "/" in a product name, and cordova-ios 8 uses the plugin ID as that name.
// Rename the product in the generated manifests. Before an uninstall, rename it back so cordova-ios finds its own lines.
const fs = require('fs')
const path = require('path')

module.exports = function ({ hook, opts }) {
  const id = opts.plugin.id
  const safe = id.replace('@', '').replace('/', '-')
  const [from, to] = hook === 'before_plugin_uninstall' ? [safe, id] : [id, safe]
  const packages = path.join(opts.projectRoot, 'platforms/ios/packages')
  const manifest = path.join(packages, id, 'Package.swift')
  if (!fs.existsSync(manifest)) return // not installed as a copy, for example --link
  for (const file of [manifest, path.join(packages, 'cordova-ios-plugins/Package.swift')]) {
    const text = fs.readFileSync(file, 'utf8')
    fs.writeFileSync(file, text.split(`library(name: "${from}"`).join(`library(name: "${to}"`)
      .split(`product(name: "${from}"`).join(`product(name: "${to}"`))
  }
}
