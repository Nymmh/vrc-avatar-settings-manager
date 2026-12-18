import { app, dialog } from 'electron'
import { Logger } from 'electron-log'
import Database from 'better-sqlite3'
import { autoUpdater, type ProgressInfo, type UpdateInfo } from 'electron-updater'
import { exportAllForUpdate } from '../file/exportAllForUpdate'
import type { AppUpdateController, AppUpdateStatus } from '../types/appUpdate'

function formatUpdateErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message.trim()
  }

  if (typeof error === 'string' && error.trim().length > 0) {
    return error.trim()
  }

  return 'Could not check for updates.'
}

export function createAppUpdater(
  log: Logger,
  avatarDB: Database,
  signal?: AbortSignal,
  reportStatus?: (status: AppUpdateStatus) => void
): AppUpdateController {
  let stopped = signal?.aborted === true
  let availableVersion: string | undefined
  let downloadedVersion: string | undefined
  let lastReportedPercent = -1
  let activeCheckManual = false
  let activeCheckPromise: Promise<AppUpdateStatus> | null = null
  let installInProgress = false
  let promptOpen = false

  let currentStatus: AppUpdateStatus = app.isPackaged
    ? { state: 'idle', message: 'Updates have not been checked yet' }
    : { state: 'unavailable', message: 'Updates are only available in packaged builds' }

  const publishStatus = (nextStatus: AppUpdateStatus): AppUpdateStatus => {
    currentStatus = nextStatus
    if (!stopped) {
      reportStatus?.(nextStatus)
    }
    return nextStatus
  }

  publishStatus(currentStatus)

  const installUpdate = async (
    showFailureDialog = false
  ): Promise<{
    success: boolean
    message: string
  }> => {
    if (stopped || signal?.aborted) {
      return { success: false, message: 'ASM is closing' }
    }

    if (!downloadedVersion) {
      return { success: false, message: 'No downloaded update is ready to install' }
    }

    if (installInProgress) {
      return { success: false, message: 'Update installation is already in progress' }
    }

    const versionToInstall = downloadedVersion
    installInProgress = true
    publishStatus({
      state: 'installing',
      version: versionToInstall,
      message: 'Backing up saved data before installing update...'
    })
    log.info('App closing and installing update...')

    let backupResult: exportAllConfigsPromiseInterface
    try {
      backupResult = await exportAllForUpdate(log, avatarDB)
    } catch (error) {
      log.error('Pre-update backup threw an error:', error)
      backupResult = {
        success: false,
        message: formatUpdateErrorMessage(error)
      }
    }

    if (stopped || signal?.aborted) {
      installInProgress = false
      return { success: false, message: 'ASM is closing' }
    }

    if (!backupResult.success) {
      const reason = backupResult.message || 'Could not back up saved data'
      const failureMessage = `Pre-update backup failed: ${reason} Update was not installed`
      log.error(failureMessage)
      installInProgress = false
      publishStatus({
        state: 'downloaded',
        version: versionToInstall,
        message: failureMessage
      })

      if (showFailureDialog) {
        dialog.showErrorBox('Update Cancelled', failureMessage)
      }

      return { success: false, message: failureMessage }
    }

    publishStatus({
      state: 'installing',
      version: versionToInstall,
      message: `Installing version ${versionToInstall}...`
    })
    autoUpdater.quitAndInstall()
    return { success: true, message: `Installing version ${versionToInstall}...` }
  }

  const onError = (e: Error): void => {
    const errorMessage = e == null ? 'unknown' : (e.stack || e).toString()
    log.warn('Update error:', errorMessage)

    if (stopped || signal?.aborted) {
      return
    }

    const summary = formatUpdateErrorMessage(e)
    publishStatus({
      state: 'error',
      manual: activeCheckManual,
      message: activeCheckManual ? `Update check failed: ${summary}` : 'Could not check for updates'
    })
  }

  const onCheckingForUpdate = (): void => {
    if (stopped || signal?.aborted) {
      return
    }

    log.info('Checking for updates...')
    publishStatus({
      state: 'checking',
      manual: activeCheckManual,
      message: 'Checking for updates...'
    })
  }

  const onUpdateAvailable = (info?: UpdateInfo): void => {
    if (stopped || signal?.aborted) {
      return
    }

    availableVersion = info?.version
    lastReportedPercent = -1
    log.info('Update available')
    publishStatus({
      state: 'downloading',
      version: availableVersion,
      progress: 0,
      manual: activeCheckManual,
      message: availableVersion
        ? `Downloading version ${availableVersion}...`
        : 'Downloading update...'
    })
  }

  const onUpdateNotAvailable = (): void => {
    if (stopped || signal?.aborted) {
      return
    }

    log.info('No update available')
    publishStatus({
      state: 'up-to-date',
      manual: activeCheckManual,
      message: 'You are on the latest version'
    })
  }

  const onDownloadProgress = (progress: ProgressInfo): void => {
    if (stopped || signal?.aborted) {
      return
    }

    const roundedPercent = Math.max(0, Math.min(100, Math.round(progress.percent)))
    if (roundedPercent === lastReportedPercent) {
      return
    }

    lastReportedPercent = roundedPercent
    const targetLabel = availableVersion ? `version ${availableVersion}` : 'update'
    publishStatus({
      state: 'downloading',
      version: availableVersion,
      progress: roundedPercent,
      manual: activeCheckManual,
      message: `Downloading ${targetLabel}... (${roundedPercent}%)`
    })
  }

  const onUpdateDownloaded = async (info: UpdateInfo): Promise<void> => {
    if (stopped || signal?.aborted) {
      return
    }

    downloadedVersion = info.version
    availableVersion = info.version
    log.info(`Update downloaded: Version ${info.version}`)
    publishStatus({
      state: 'downloaded',
      version: info.version,
      progress: 100,
      manual: activeCheckManual,
      message: `Version ${info.version} is ready to install`
    })

    if (promptOpen || installInProgress) {
      return
    }

    promptOpen = true
    try {
      const result = await dialog.showMessageBox({
        type: 'question',
        title: 'Update Available',
        message: `Would you like to install version ${info.version} now?`,
        buttons: ['Yes', 'Later']
      })

      if (stopped || signal?.aborted) {
        return
      }

      if (result.response === 0) {
        await installUpdate(true)
      } else {
        log.info('User chose to install the update later')
      }
    } finally {
      promptOpen = false
    }
  }

  let listenersAttached = false

  const attachListeners = (): void => {
    if (listenersAttached) {
      return
    }

    autoUpdater.logger = log
    autoUpdater.allowPrerelease = false
    autoUpdater.autoDownload = true
    autoUpdater.autoInstallOnAppQuit = false

    autoUpdater.on('error', onError)
    autoUpdater.on('checking-for-update', onCheckingForUpdate)
    autoUpdater.on('update-available', onUpdateAvailable)
    autoUpdater.on('update-not-available', onUpdateNotAvailable)
    autoUpdater.on('download-progress', onDownloadProgress)
    autoUpdater.on('update-downloaded', onUpdateDownloaded)
    listenersAttached = true
  }

  const stop = (): void => {
    if (stopped) {
      return
    }

    stopped = true
    if (listenersAttached) {
      autoUpdater.off('error', onError)
      autoUpdater.off('checking-for-update', onCheckingForUpdate)
      autoUpdater.off('update-available', onUpdateAvailable)
      autoUpdater.off('update-not-available', onUpdateNotAvailable)
      autoUpdater.off('download-progress', onDownloadProgress)
      autoUpdater.off('update-downloaded', onUpdateDownloaded)
      listenersAttached = false
    }
  }

  signal?.addEventListener('abort', stop, { once: true })

  if (app.isPackaged && !stopped) {
    attachListeners()
  }

  const checkForUpdates = async (manual = false): Promise<AppUpdateStatus> => {
    if (stopped || signal?.aborted) {
      return currentStatus
    }

    if (!app.isPackaged) {
      log.info('ASM is not packaged. Skipping update check')
      return publishStatus({
        state: 'unavailable',
        manual,
        message: 'Updates are only available in packaged builds'
      })
    }

    if (installInProgress) {
      return currentStatus
    }

    if (downloadedVersion) {
      return publishStatus({
        state: 'downloaded',
        version: downloadedVersion,
        progress: 100,
        manual,
        message: `Version ${downloadedVersion} is ready to install`
      })
    }

    if (activeCheckPromise) {
      if (manual) {
        activeCheckManual = true
      }
      return activeCheckPromise
    }

    attachListeners()
    activeCheckManual = manual
    publishStatus({
      state: 'checking',
      manual,
      message: 'Checking for updates...'
    })

    const runCheck = async (): Promise<AppUpdateStatus> => {
      try {
        await autoUpdater.checkForUpdates()
        return currentStatus
      } catch (error) {
        if (!stopped && !signal?.aborted) {
          log.warn('Update check failed:', error)
          const summary = formatUpdateErrorMessage(error)
          publishStatus({
            state: 'error',
            manual: activeCheckManual,
            message: activeCheckManual
              ? `Update check failed: ${summary}`
              : 'Could not check for updates.'
          })
        }
        return currentStatus
      } finally {
        activeCheckPromise = null
      }
    }

    activeCheckPromise = runCheck()
    return activeCheckPromise
  }

  return {
    getStatus: () => currentStatus,
    checkForUpdates,
    installUpdate: () => installUpdate(false),
    stop
  }
}

export function update(
  log: Logger,
  avatarDB: Database,
  signal?: AbortSignal,
  reportStatus?: (status: AppUpdateStatus) => void
): AppUpdateController {
  const controller = createAppUpdater(log, avatarDB, signal, reportStatus)
  void controller.checkForUpdates(false)
  return controller
}
