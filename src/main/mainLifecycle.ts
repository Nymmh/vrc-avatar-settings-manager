import { handleIpc } from '../ipc/handleIpc'
import path from 'path'
import { app, shell, BrowserWindow, ipcMain } from 'electron'
import { electronApp, is } from '@electron-toolkit/utils'
import log from 'electron-log/main'
import { avatarDatabase } from './avatarDatabase'
import icon from '../../resources/icon.png?asset'
import { syncAllAvatarNames } from '../database/syncAllAvatarNames'
import { checkDataFolder } from '../file/checkDataFolder'
import { startOSC } from '../osc/startOSC'
import { canBindUdpPort, testOSCConnection } from '../osc/testOSCConnection'
import type { AppUpdateController } from '../types/appUpdate'
import type { OSCConnection, OSCStartupStatus } from '../types/osc'
import type { OSCPortSettings, OSCPortStatus } from '../types/oscPorts'
import { DEFAULT_OSC_SEND_PORT, validateOSCPortSettings } from '../helpers/oscPorts'
import { getOSCPortSettings } from '../database/getOSCPortSettings'
import { setOSCPortSettings } from '../database/setOSCPortSettings'
import { registerAppUpdateNotifications } from './appUpdateNotifications'
import { registerOSCStartupNotifications } from './oscStartupNotifications'
import { OSCHandler } from '../osc/oscHandler'
import { ASMStorage } from './ASMStorage'
import { ipcHandlers } from '../ipc/handlers/ipcHandler'
import { deleteOldLog } from '../file/deleteOldLog'
import { update } from './update'
import { VRChatMonitor } from './VRChatMonitor'
import { isVRChatRunning } from '../helpers/isVRChatRunning'
import { VRChatLogMonitor } from '../file/getVRChatLog'

let mainWindow: BrowserWindow | null = null
let oscConnection: OSCConnection | null = null
let getActiveOscReceivePort: (() => number | null) | null = null
let pendingReceivePort: number | null = null
let oscSessionController: AbortController | null = null
let oscSetupPromise: Promise<void> | null = null
let reportOSCStartup: ((status: OSCStartupStatus) => void) | null = null
let oscReloadQueue: Promise<unknown> = Promise.resolve()
let avatarDB: ReturnType<typeof avatarDatabase> | null = null
let asmStorage: ASMStorage | null = null
let vrchatMonitor: VRChatMonitor | null = null
let vrchatLogMonitor: VRChatLogMonitor | null = null
let appUpdater: AppUpdateController | null = null

export async function openWindow(signal: AbortSignal): Promise<void> {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
    return
  }

  const outDir = path.join(app.getAppPath(), 'out')
  const window = new BrowserWindow({
    width: 1300,
    height: 800,
    show: false,
    autoHideMenuBar: true,
    icon: icon,
    webPreferences: {
      preload: path.join(outDir, 'preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      spellcheck: false
    }
  })

  const cancelled = Promise.withResolvers<void>()
  const cancelNavigation = (): void => cancelled.resolve()
  mainWindow = window
  window.once('ready-to-show', () => window.show())
  window.once('closed', () => {
    if (mainWindow === window) mainWindow = null
    cancelNavigation()
  })

  window.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  let closeReq: Electron.Event | undefined
  const rememberClose = (event: Electron.Event): void => {
    closeReq = event
  }

  window.on('close', rememberClose)
  signal.addEventListener('abort', cancelNavigation, { once: true })

  try {
    if (signal.aborted || window.isDestroyed()) return

    const navigation =
      is.dev && process.env['ELECTRON_RENDERER_URL']
        ? window.loadURL(process.env['ELECTRON_RENDERER_URL'])
        : window.loadFile(path.join(outDir, 'renderer/index.html'))
    await Promise.race([navigation, cancelled.promise])
  } catch (e) {
    if ((!closeReq || closeReq.defaultPrevented) && !signal.aborted && !window.isDestroyed()) {
      throw e
    }
  } finally {
    if (closeReq && !closeReq.defaultPrevented) await cancelled.promise
    window.off('close', rememberClose)
    signal.removeEventListener('abort', cancelNavigation)
  }
}

function currentActiveReceivePort(): number | null {
  return oscConnection?.activeReceivePort ?? getActiveOscReceivePort?.() ?? null
}

function getCurrentOSCPortStatus(db: ReturnType<typeof avatarDatabase>): OSCPortStatus {
  const saved = getOSCPortSettings(db, log)

  return {
    ...saved,
    activeReceivePort: currentActiveReceivePort()
  }
}

async function setupOSC(
  appSignal: AbortSignal,
  db: ReturnType<typeof avatarDatabase>,
  portSettings: OSCPortSettings = getOSCPortSettings(db, log)
): Promise<void> {
  log.info(
    `Loaded OSC ports: send ${portSettings.sendPort}, receive ${portSettings.receivePort ?? 'auto'}`
  )
  reportOSCStartup ??= registerOSCStartupNotifications(ipcMain, () => mainWindow)
  const reportStatus = reportOSCStartup

  const sessionController = new AbortController()
  oscSessionController = sessionController
  const sessionSignal = AbortSignal.any([appSignal, sessionController.signal])

  const setup = (async () => {
    const connection = await startOSC(
      log,
      reportStatus,
      sessionSignal,
      (client, controls) => {
        if (!mainWindow || !asmStorage) throw new Error('App closed during OSC setup')
        const handler = new OSCHandler(log, mainWindow, db, client, asmStorage)
        const logMonitor = new VRChatLogMonitor(log, () => monitor.onNewLogFileFound())
        const monitor = new VRChatMonitor(
          log,
          mainWindow,
          asmStorage,
          logMonitor,
          handler,
          reportStatus,
          controls
        )
        vrchatMonitor = monitor
        vrchatLogMonitor = logMonitor
        getActiveOscReceivePort = controls.getReceivePort

        return {
          start: () => monitor.start(sessionSignal),
          handleMessage: (data) => {
            void monitor.handleOSCMessage(data).catch((error) => {
              log.error('Error handling OSC message:', error)
            })
          },
          stop() {
            monitor.stop()
            handler.cleanup()
          }
        }
      },
      portSettings
    )

    if (!connection) return
    if (sessionSignal.aborted || !mainWindow || !asmStorage) {
      await connection.stop()
      return
    }

    oscConnection = connection
    asmStorage.setPendingState(false)
  })()

  oscSetupPromise = setup
  pendingReceivePort = portSettings.receivePort

  try {
    await setup
  } finally {
    if (oscSetupPromise === setup) {
      oscSetupPromise = null
      pendingReceivePort = null
    }
  }
}

function reloadOSCWithSettings(
  appSignal: AbortSignal,
  db: ReturnType<typeof avatarDatabase>,
  settings: OSCPortSettings
): Promise<{ success: boolean; message: string; status?: OSCPortStatus }> {
  const run = oscReloadQueue.then(async () => {
    const { settings: nextSettings, error } = validateOSCPortSettings(settings)

    if (!nextSettings) {
      log.warn(
        `Invalid OSC port update: send ${String(settings.sendPort)}, receive ${String(settings.receivePort ?? 'auto')}`
      )
      return {
        success: false,
        message: error ?? 'Invalid OSC port settings'
      }
    }

    if (
      nextSettings.receivePort !== null &&
      nextSettings.receivePort !== currentActiveReceivePort()
    ) {
      const bindCheck = await canBindUdpPort(nextSettings.receivePort)

      if (!bindCheck.ok) {
        const message = `Receive port ${nextSettings.receivePort} is already in use or blocked (${bindCheck.code ?? 'error'}).`

        log.warn(
          `OSC port update failed: port ${nextSettings.receivePort} unavailable (${bindCheck.code ?? 'error'})`
        )

        return {
          success: false,
          message
        }
      }
    }

    if (appSignal.aborted) {
      return {
        success: false,
        message: 'App is shutting down'
      }
    }

    const saved = setOSCPortSettings(db, nextSettings, log)
    if (!saved) {
      return {
        success: false,
        message: 'Could not save OSC port settings'
      }
    }

    log.info(
      `Applying OSC ports: send ${nextSettings.sendPort}, receive ${nextSettings.receivePort ?? 'auto'}`
    )

    oscSessionController?.abort()
    oscSessionController = null
    const inFlightSetup = oscSetupPromise
    const previousConnection = oscConnection
    oscConnection = null
    getActiveOscReceivePort = null
    vrchatMonitor = null
    vrchatLogMonitor = null

    await Promise.allSettled([inFlightSetup, previousConnection?.stop()])

    if (appSignal.aborted || !mainWindow || !asmStorage) {
      return {
        success: false,
        message: 'App is shutting down'
      }
    }

    asmStorage.cleanState()
    asmStorage.setPendingState(true)

    void setupOSC(appSignal, db, nextSettings).catch((err) => {
      if (!appSignal.aborted) {
        log.error('Failed to restart OSC with updated ports:', err)
      }
    })

    return {
      success: true,
      message: 'OSC ports saved and reconnecting...',
      status: getCurrentOSCPortStatus(db)
    }
  })

  oscReloadQueue = run.catch(() => {})
  return run
}

export async function startLifecycle(
  signal: AbortSignal,
  beginStage: (stage: 'storage' | 'database' | 'window' | 'OSC') => void
): Promise<void> {
  beginStage('storage')
  const dataFolder = checkDataFolder()
  log.initialize()
  log.transports.file.resolvePathFn = () => path.join(dataFolder.folderPath, 'meow.log')
  log.transports.file.fileName = 'meow.log'
  log.transports.file.format = '[{y}-{m}-{d} {h}:{i}:{s}.{ms}] [{level}] {text}'
  log.transports.file.maxSize = 5 * 1024 * 1024
  log.transports.file.level = 'info'
  log.info(`Meow Meow starting...`)
  log.info(`Version: ${app.getVersion()}`)
  process.on('uncaughtException', (e) => log.error('Uncaught Exception:', e))
  process.on('unhandledRejection', (e) => log.error('Unhandled Promise Rejection:', e))
  deleteOldLog(log, dataFolder.folderPath)

  beginStage('database')
  avatarDB = avatarDatabase(log)

  beginStage('window')
  electronApp.setAppUserModelId('com.nymh.avatarsettingsmanager')
  asmStorage = new ASMStorage()

  ipcHandlers({
    log,
    avatarDB,
    storage: asmStorage,
    getMainWindow: () => mainWindow,
    getOSCClient: () => oscConnection?.client ?? null,
    dataFolder
  })

  handleIpc(
    'isVRChatRunning',
    async () => (await isVRChatRunning(signal, log)) ?? vrchatMonitor?.getStatus() ?? false
  )

  handleIpc('skipVRChatCheck', (event) => {
    if (event.sender !== mainWindow?.webContents) return false
    return vrchatMonitor?.skipVRChatCheck() ?? false
  })

  handleIpc('getOSCPortSettings', (event) => {
    if (event.sender !== mainWindow?.webContents || !avatarDB) {
      return {
        sendPort: DEFAULT_OSC_SEND_PORT,
        receivePort: null,
        activeReceivePort: null
      }
    }
    return getCurrentOSCPortStatus(avatarDB)
  })

  handleIpc('setOSCPortSettings', async (event, settings) => {
    if (event.sender !== mainWindow?.webContents || !avatarDB) {
      return {
        success: false,
        message: 'Could not update OSC ports'
      }
    }
    return reloadOSCWithSettings(signal, avatarDB, settings)
  })

  handleIpc('testOSCPortConnection', async (event, settings) => {
    if (event.sender !== mainWindow?.webContents) {
      return {
        success: false,
        message: 'Could not test OSC connection'
      }
    }

    const { settings: validSettings, error } = validateOSCPortSettings(settings)
    if (!validSettings) {
      return {
        success: false,
        message: error ?? 'Invalid OSC port settings'
      }
    }

    await oscReloadQueue

    return testOSCConnection({
      settings: validSettings,
      activeReceivePort: currentActiveReceivePort() ?? pendingReceivePort,
      isOSCConnected: vrchatMonitor?.isOSCConnected() ?? false,

      isVRChatRunning: async () => {
        const running = await isVRChatRunning(signal, log)
        return (
          running === true ||
          (vrchatMonitor?.isOSCConnected() ?? false) ||
          (running === null && (vrchatMonitor?.getStatus() ?? false))
        )
      },
      getVRChatDiagnostics: async () =>
        (await (vrchatLogMonitor ?? new VRChatLogMonitor(log)).getOscAdvertisementDiagnostics(
          true
        )) ?? null,
      log
    })
  })

  const reportAppUpdate = registerAppUpdateNotifications(ipcMain, () => mainWindow)

  handleIpc('checkForAppUpdates', async (event) => {
    if (event.sender !== mainWindow?.webContents) {
      return { state: 'error', manual: true, message: 'Unauthorized update request.' }
    }

    if (!appUpdater) {
      return { state: 'idle', manual: true, message: 'Updater is still initializing.' }
    }

    return appUpdater.checkForUpdates(true)
  })

  handleIpc('installAppUpdate', async (event) => {
    if (event.sender !== mainWindow?.webContents) {
      return { success: false, message: 'Unauthorized update install request.' }
    }

    if (!appUpdater) {
      return { success: false, message: 'Updater is still initializing.' }
    }

    return appUpdater.installUpdate()
  })

  await openWindow(signal)
  if (signal.aborted) return
  if (!mainWindow) {
    app.quit()
    return
  }
  syncAllAvatarNames(log, avatarDB)

  void Promise.resolve(update(log, avatarDB, signal, reportAppUpdate))
    .then((controller) => {
      if (!controller) {
        return
      }

      if (signal.aborted) {
        controller.stop()
        return
      }

      appUpdater = controller
    })
    .catch((error) => {
      if (!signal.aborted) {
        log.error('Update initialization failed:', error)
      }
    })

  beginStage('OSC')
  await setupOSC(signal, avatarDB)
  if (!oscConnection || signal.aborted) return

  log.info('App is ready')
}

export async function stopLifecycle(): Promise<void> {
  try {
    log.info('Meow Meow is shutting down...')
    appUpdater?.stop()
    appUpdater = null
    oscSessionController?.abort()
    oscSessionController = null
    await Promise.allSettled([oscReloadQueue, oscSetupPromise, oscConnection?.stop()])
  } catch (e) {
    log.error('Error stopping OSC during shutdown: ', e)
  } finally {
    try {
      asmStorage?.cleanState()
    } finally {
      avatarDB?.close()
      log.info('Everything cleaned up!')
      log.info('---------------------------------------')
    }
  }
}
