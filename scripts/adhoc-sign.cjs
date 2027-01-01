// afterPack hook for builds without an Apple certificate. An Apple Silicon Mac reports a downloaded
// app with no valid signature as "damaged", so seal the bundle with an ad-hoc signature.
// electron-builder loads hooks with require().
/* eslint-disable @typescript-eslint/no-require-imports */
const { execFileSync } = require('node:child_process')
const path = require('node:path')

module.exports = async ({ electronPlatformName, appOutDir, packager }) => {
  if (electronPlatformName !== 'darwin') return
  const app = path.join(appOutDir, `${packager.appInfo.productFilename}.app`)
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' })
}
