import { app } from 'electron'
import fs from 'fs'

// Allow isolated developer/runtime checks without sharing the normal app profile.
// Must run BEFORE app.requestSingleInstanceLock() so isolated instances use their own lock.
if (process.env.SLIDEV_STUDIO_USER_DATA_DIR) {
  fs.mkdirSync(process.env.SLIDEV_STUDIO_USER_DATA_DIR, { recursive: true })
  app.setPath('userData', process.env.SLIDEV_STUDIO_USER_DATA_DIR)
}

export const hasSingleInstanceLock = app.requestSingleInstanceLock()
if (!hasSingleInstanceLock) app.quit()
