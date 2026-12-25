<script lang="ts" setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import type { AppUpdateStatus } from '../../../types/appUpdate'
import type { OSCPortSettings, OSCPortTestResult } from '../../../types/oscPorts'
import {
  DEFAULT_OSC_RECEIVE_PORT,
  DEFAULT_OSC_SEND_PORT,
  isDefaultOSCPortSettings,
  validateOSCPortSettings
} from '../../../helpers/oscPorts'
import { appStorage } from '../composables/appStorage'
import { handleChangeView } from '@renderer/composables/changeView'
import Button from '../components/Button.vue'
import Card from '../components/Card.vue'
import InputText from '../components/InputText.vue'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'

const appStore = appStorage()

let intervalLogUpdate: number | null = null
let cleanupParameterRate: (() => void) | null = null
let cleanupAppUpdate: (() => void) | null = null
let cleanupOSCStartup: (() => void) | null = null
const logFileSize = ref('0MB')
const savedOscPorts = ref<OSCPortSettings>({
  sendPort: DEFAULT_OSC_SEND_PORT,
  receivePort: DEFAULT_OSC_RECEIVE_PORT
})
const activeOscReceivePort = ref<number | null>(null)
const sendPortInput = ref(String(DEFAULT_OSC_SEND_PORT))
const receivePortInput = ref('')
const isSavingOscPorts = ref(false)
const isTestingOscPorts = ref(false)
const oscPortError = ref('')
const oscPortTestResult = ref<OSCPortTestResult | null>(null)

const showResetOscPorts = computed(() => {
  const savedChanged = !isDefaultOSCPortSettings(savedOscPorts.value)
  const draftChanged =
    sendPortInput.value.trim() !== String(DEFAULT_OSC_SEND_PORT) ||
    receivePortInput.value.trim() !== ''
  return savedChanged || draftChanged
})
const appVersion = ref('')
const updateStatus = ref<AppUpdateStatus>({
  state: 'idle',
  message: 'Updates have not been checked yet.'
})
const isUpdateBusy = computed(
  () =>
    updateStatus.value.state === 'checking' ||
    updateStatus.value.state === 'downloading' ||
    updateStatus.value.state === 'installing'
)
const checkUpdateButtonLabel = computed(() => {
  if (updateStatus.value.state === 'checking') {
    return 'Checking...'
  }

  if (updateStatus.value.state === 'downloading') {
    return typeof updateStatus.value.progress === 'number'
      ? `Downloading (${updateStatus.value.progress}%)...`
      : 'Downloading...'
  }

  if (updateStatus.value.state === 'installing') {
    return 'Installing...'
  }

  return 'Check for Updates'
})
const saveFaceTracking = ref(false)
const copyForDiscord = ref(false)
const applyConfigBuffer = ref(false)
const updateRate = ref('0 params/sec')
const exportedFiles = ref<{
  fullExports: number
  avatarExports: number
  configExports: number
  totalSize: string
}>({
  fullExports: 0,
  avatarExports: 0,
  configExports: 0,
  totalSize: '0MB'
})

const settingsScrollOverlayProps = {
  element: 'div',
  defer: true,
  options: {
    scrollbars: {
      autoHide: 'move',
      autoHideDelay: 300
    }
  }
}

const getLogFileSize = async (): Promise<void> => {
  const size = await window.appApi.getLogFileSize()
  logFileSize.value = size
}

const openExportDirectory = async (): Promise<void> => {
  try {
    await window.appApi.openExportDirectory()
  } catch {
    emit('notification', { type: 'error', title: 'Could Not Open Export Folder' })
  }
}

const openLogDirectory = async (): Promise<void> => {
  try {
    await window.appApi.openLogFile()
  } catch {
    emit('notification', { type: 'error', title: 'Could Not Open Log Folder' })
  }
}

const deleteLogFile = async (): Promise<void> => {
  const success = await window.appApi.deleteLogFile()

  if (success) {
    logFileSize.value = '0MB'
    emit('notification', {
      type: 'success',
      title: 'Log Deleted'
    })
  } else {
    emit('notification', {
      type: 'error',
      title: 'Log Deletion Failed'
    })
  }
}

const getSaveFaceTrackingSetting = async (): Promise<void> => {
  const setting = await window.appApi.getSaveFaceTrackingSetting()
  saveFaceTracking.value = setting
}

const getCopyForDiscordSetting = async (): Promise<void> => {
  const setting = await window.appApi.getCopyForDiscordSetting()
  copyForDiscord.value = setting
}

const getApplyConfigBufferSetting = async (): Promise<void> => {
  const setting = await window.appApi.getApplyConfigBufferSetting()
  applyConfigBuffer.value = setting
}

const setSaveFaceTrackingSetting = async (): Promise<void> => {
  const newValue = !saveFaceTracking.value
  const res = await window.appApi.setSaveFaceTrackingSetting(newValue)
  saveFaceTracking.value = newValue

  if (res) {
    emit('notification', {
      type: 'success',
      title: 'Save Face Tracking Setting Updated'
    })
  } else {
    emit('notification', {
      type: 'error',
      title: 'Save Face Tracking Setting Update Failed'
    })
  }
}

const setCopyForDiscordSetting = async (): Promise<void> => {
  const newValue = !copyForDiscord.value
  const res = await window.appApi.setCopyForDiscordSetting(newValue)
  copyForDiscord.value = newValue

  if (res) {
    emit('notification', {
      type: 'success',
      title: 'Discord Copy Format Setting Updated'
    })
  } else {
    emit('notification', {
      type: 'error',
      title: 'Discord Copy Format Setting Update Failed'
    })
  }
}

const setApplyConfigBufferSetting = async (): Promise<void> => {
  const newValue = !applyConfigBuffer.value
  const res = await window.appApi.setApplyConfigBufferSetting(newValue)
  applyConfigBuffer.value = newValue

  if (res) {
    emit('notification', {
      type: 'success',
      title: 'Config Buffer Setting Updated'
    })
  } else {
    emit('notification', {
      type: 'error',
      title: 'Config Buffer Setting Update Failed'
    })
  }
}

const setLowPerformanceModeSetting = async (): Promise<void> => {
  const newValue = !appStore.value.lowPerformanceMode
  const res = await window.appApi.setLowPerformanceModeSetting(newValue)

  if (res) {
    appStore.value.lowPerformanceMode = newValue
    emit('notification', {
      type: 'success',
      title: 'Low Performance Mode Setting Updated'
    })
  } else {
    emit('notification', {
      type: 'error',
      title: 'Low Performance Mode Setting Update Failed'
    })
  }
}

const paramUpdateRate = (): void => {
  cleanupParameterRate = window.appApi.parameterRateUpdate((rate: string) => {
    updateRate.value = rate
  })
}

const deleteDatabase = async (): Promise<void> => {
  const success = await window.appApi.deleteDatabase()
  emit('notification', {
    type: success ? 'success' : 'error',
    title: success ? 'Database Deleted' : 'Database Deletion Failed'
  })
}

const getExportedFileCount = async (): Promise<void> => {
  const res = await window.appApi.getExportedFileCount()
  if (!res) return
  exportedFiles.value.fullExports = res.fullExports
  exportedFiles.value.avatarExports = res.avatarExports
  exportedFiles.value.configExports = res.configExports
  exportedFiles.value.totalSize = res.totalSize
}

const handleExport = async (): Promise<void> => {
  const res = await window.avatarApi.exportAllConfigs()

  let type = 'success'
  let title = 'Export Successful'

  if (!res.success) {
    type = 'error'
    title = 'Export Failed'
  }

  getExportedFileCount()

  emit('notification', {
    type,
    title,
    text: res.message
  })
}

const handleImport = async (): Promise<void> => {
  const res = await window.avatarApi.importAllConfigs()

  let type = 'success'
  let title = 'Import Successful'

  if (!res.success) {
    type = 'error'
    title = 'Import Failed'
  }

  appStore.value.dataTableRefresh = true

  emit('notification', {
    type,
    title,
    text: res.message
  })
}

const handlePortInput = ({ id, value }: { id: string; value: string }): void => {
  oscPortError.value = ''
  oscPortTestResult.value = null

  if (id === 'osc-send-port') {
    sendPortInput.value = value
  } else if (id === 'osc-receive-port') {
    receivePortInput.value = value
  }
}

const getOSCPortSettings = async (): Promise<void> => {
  const status = await window.appApi.getOSCPortSettings()
  savedOscPorts.value = {
    sendPort: status.sendPort,
    receivePort: status.receivePort
  }

  activeOscReceivePort.value = status.activeReceivePort
  sendPortInput.value = String(status.sendPort)
  receivePortInput.value = status.receivePort === null ? '' : String(status.receivePort)
}

const handleSaveOscPorts = async (): Promise<void> => {
  if (isSavingOscPorts.value || isTestingOscPorts.value) return
  oscPortError.value = ''
  oscPortTestResult.value = null

  const { settings, error } = validateOSCPortSettings({
    sendPort: sendPortInput.value,
    receivePort: receivePortInput.value
  })

  if (!settings) {
    oscPortError.value = error ?? 'Invalid OSC port settings'
    return
  }

  isSavingOscPorts.value = true
  try {
    const res = await window.appApi.setOSCPortSettings(settings)
    if (res.success) {
      savedOscPorts.value = { ...settings }
      sendPortInput.value = String(settings.sendPort)
      receivePortInput.value = settings.receivePort === null ? '' : String(settings.receivePort)

      if (res.status) activeOscReceivePort.value = res.status.activeReceivePort

      emit('notification', {
        type: 'success',
        title: 'OSC Ports Saved',
        text: res.message
      })
    } else {
      oscPortError.value = res.message ?? 'Could not save OSC ports'
      emit('notification', {
        type: 'error',
        title: 'OSC Ports Update Failed',
        text: res.message
      })
    }
  } finally {
    isSavingOscPorts.value = false
  }
}

const handleTestOscPorts = async (): Promise<void> => {
  if (isSavingOscPorts.value || isTestingOscPorts.value) return
  oscPortError.value = ''
  oscPortTestResult.value = null

  const { settings, error } = validateOSCPortSettings({
    sendPort: sendPortInput.value,
    receivePort: receivePortInput.value
  })

  if (!settings) {
    oscPortError.value = error ?? 'Invalid OSC port settings'
    return
  }

  isTestingOscPorts.value = true
  try {
    const res = await window.appApi.testOSCPortConnection(settings)
    oscPortTestResult.value = res

    emit('notification', {
      type: res.success ? 'success' : 'error',
      title: res.success ? 'OSC Connection OK' : 'OSC Connection Test Failed',
      text: res.message
    })
  } finally {
    isTestingOscPorts.value = false
  }
}

const handleResetOscPorts = async (): Promise<void> => {
  if (isSavingOscPorts.value || isTestingOscPorts.value) return
  oscPortError.value = ''
  oscPortTestResult.value = null

  const defaults: OSCPortSettings = {
    sendPort: DEFAULT_OSC_SEND_PORT,
    receivePort: DEFAULT_OSC_RECEIVE_PORT
  }

  if (isDefaultOSCPortSettings(savedOscPorts.value)) {
    sendPortInput.value = String(defaults.sendPort)
    receivePortInput.value = ''
    return
  }

  isSavingOscPorts.value = true
  try {
    const res = await window.appApi.setOSCPortSettings(defaults)

    if (res.success) {
      savedOscPorts.value = defaults
      sendPortInput.value = String(defaults.sendPort)
      receivePortInput.value = ''

      if (res.status) activeOscReceivePort.value = res.status.activeReceivePort

      emit('notification', {
        type: 'success',
        title: 'OSC Ports Reset',
        text: 'Restored default OSC ports (9000 / Auto)'
      })
    } else {
      oscPortError.value = res.message ?? 'Could not reset OSC ports'
      emit('notification', {
        type: 'error',
        title: 'OSC Ports Reset Failed',
        text: res.message
      })
    }
  } finally {
    isSavingOscPorts.value = false
  }
}

const getAppVersion = async (): Promise<void> => {
  appVersion.value = await window.appApi.appVersion()
}

const subscribeToAppUpdates = (): void => {
  cleanupAppUpdate = window.appApi.onAppUpdateStatus((status: AppUpdateStatus) => {
    updateStatus.value = status
  })
}

const handleCheckForUpdates = async (): Promise<void> => {
  if (isUpdateBusy.value) {
    return
  }

  const status = await window.appApi.checkForAppUpdates()
  updateStatus.value = status

  if (status.state === 'up-to-date') {
    emit('notification', {
      type: 'success',
      title: 'Up to Date',
      text: status.message
    })
    return
  }

  if (status.state === 'downloaded') {
    emit('notification', {
      type: 'success',
      title: 'Update Ready',
      text: status.message
    })
    return
  }

  if (status.state === 'downloading' || status.state === 'available') {
    emit('notification', {
      type: 'info',
      title: 'Update Available',
      text: status.message
    })
    return
  }

  if (status.state === 'unavailable') {
    emit('notification', {
      type: 'warn',
      title: 'Updates Unavailable',
      text: status.message
    })
    return
  }

  if (status.state === 'error') {
    emit('notification', {
      type: 'error',
      title: 'Update Check Failed',
      text: status.message
    })
  }
}

const handleInstallUpdate = async (): Promise<void> => {
  if (updateStatus.value.state !== 'downloaded') {
    return
  }

  const res = await window.appApi.installAppUpdate()
  if (!res.success) {
    emit('notification', {
      type: 'error',
      title: 'Update Cancelled',
      text: res.message
    })
  }
}

onMounted(() => {
  getAppVersion()
  subscribeToAppUpdates()
  getOSCPortSettings()
  cleanupOSCStartup = window.appApi.onOSCStartupStatus(() => {
    void window.appApi.getOSCPortSettings().then((status) => {
      activeOscReceivePort.value = status.activeReceivePort
    })
  })
  getLogFileSize()
  getSaveFaceTrackingSetting()
  getCopyForDiscordSetting()
  getApplyConfigBufferSetting()
  paramUpdateRate()
  getExportedFileCount()
  intervalLogUpdate = window.setInterval(() => {
    getLogFileSize()
  }, 10000)
})

onUnmounted(() => {
  if (intervalLogUpdate !== null) {
    clearInterval(intervalLogUpdate)
  }
  cleanupParameterRate?.()
  cleanupAppUpdate?.()
  cleanupOSCStartup?.()
})

const openTerms = (): void => {
  handleChangeView('Terms')
}

const openPrivacy = (): void => {
  handleChangeView('Privacy')
}

const emit = defineEmits(['notification'])
</script>

<template>
  <div
    :class="[
      'settings__wrapper',
      { 'settings__wrapper--low-performance': appStore.lowPerformanceMode }
    ]"
  >
    <component
      :is="appStore.lowPerformanceMode ? 'div' : OverlayScrollbarsComponent"
      v-bind="appStore.lowPerformanceMode ? {} : settingsScrollOverlayProps"
    >
      <div class="settings">
        <Card>
          <h2 class="settings__title">
            Incoming: <span>{{ updateRate }}</span>
          </h2>
        </Card>
        <Card>
          <div class="settings__content">
            <h2 class="settings__title">OSC Ports</h2>
            <div class="settings__card-content">
              <div class="settings__ports-inputs">
                <InputText
                  id="osc-send-port"
                  label="Send Port:"
                  placeholder="9000"
                  :model-value="sendPortInput"
                  :instant="true"
                  @update:model-value="handlePortInput"
                />
                <InputText
                  id="osc-receive-port"
                  label="Receive Port:"
                  placeholder="Auto"
                  :model-value="receivePortInput"
                  :instant="true"
                  @update:model-value="handlePortInput"
                />
              </div>
              <p class="settings__port-hint">
                Default is Send 9000 and Receive Auto. Leave Receive empty unless you changed
                VRChat's OSC ports.
                <span v-if="activeOscReceivePort !== null">
                  Current receive port: {{ activeOscReceivePort }}.
                </span>
              </p>
              <p v-if="oscPortError" class="settings__port-status failed">
                {{ oscPortError }}
              </p>
              <p
                v-else-if="oscPortTestResult"
                :class="['settings__port-status', oscPortTestResult.success ? 'success' : 'failed']"
              >
                {{ oscPortTestResult.message }}
              </p>
              <div class="settings__card-button-group settings__card-button-group--centered">
                <Button
                  :label="isSavingOscPorts ? 'Saving...' : 'Save'"
                  :small="true"
                  :hero="true"
                  tooltip="Save these ports and reconnect OSC"
                  @click="handleSaveOscPorts"
                />
                <Button
                  :label="isTestingOscPorts ? 'Testing...' : 'Test Connection'"
                  :small="true"
                  tooltip="Check if ASM can talk to VRChat using these ports"
                  @click="handleTestOscPorts"
                />
                <Button
                  v-if="showResetOscPorts"
                  label="Reset"
                  :small="true"
                  :error="true"
                  tooltip="Reset ports back to the default (9000 / Auto)"
                  @click="handleResetOscPorts"
                />
              </div>
            </div>
          </div>
        </Card>
        <div class="settings__cards-row settings__card-row--fit">
          <Card additional-class="card--fit">
            <div class="settings__content">
              <div class="settings__card-content">
                <Button
                  label="Export All"
                  :small="true"
                  tooltip="Export all data to a file"
                  @click="handleExport"
                />
                <Button
                  label="Import All"
                  :small="true"
                  tooltip="Import all data from a file"
                  @click="handleImport"
                />
              </div>
            </div>
          </Card>
          <Card additional-class="card--fit">
            <div class="settings__content">
              <h2 class="settings__title">Export Location</h2>
              <div class="settings__card-content">
                <p>Full Exports: {{ exportedFiles.fullExports }}</p>
                <p>Exported Avatars: {{ exportedFiles.avatarExports }}</p>
                <p>Exported Configs: {{ exportedFiles.configExports }}</p>
                <p>Total Size: {{ exportedFiles.totalSize }}</p>
                <div class="settings__card-button-group">
                  <Button
                    label="Open Export Directory"
                    :small="true"
                    @click="openExportDirectory"
                  />
                </div>
              </div>
            </div>
          </Card>
          <Card additional-class="card--fit">
            <div class="settings__content">
              <h2 class="settings__title">Log</h2>
              <div class="settings__card-content">
                <p>
                  Log file size: <span>{{ logFileSize }}</span>
                </p>
                <div class="settings__card-button-group">
                  <Button label="Open Log Directory" :small="true" @click="openLogDirectory" />
                  <Button
                    label="Delete"
                    :small="true"
                    :error="true"
                    tooltip="Delete Log"
                    @click="deleteLogFile"
                  />
                </div>
              </div>
            </div>
          </Card>
        </div>
        <div class="settings__cards-row settings__card-row--fit">
          <Card additional-class="card--fit">
            <div class="settings__content">
              <h2 class="settings__title">App</h2>
              <div class="settings__card-content settings__card-content--buttons">
                <Button
                  :label="applyConfigBuffer ? 'Disable Config Buffer' : 'Enable Config Buffer'"
                  :small="true"
                  :hero="!applyConfigBuffer"
                  :error="applyConfigBuffer"
                  tooltip="If your avatar has issues applying some saved parameters, enabling this may help"
                  @click="setApplyConfigBufferSetting"
                />
                <Button
                  :label="
                    copyForDiscord ? 'Disable Discord Copy Format' : 'Enable Discord Copy Format'
                  "
                  :small="true"
                  :hero="!copyForDiscord"
                  :error="copyForDiscord"
                  tooltip="If the copied share code should be put in a Discord codeblock"
                  @click="setCopyForDiscordSetting"
                />
                <Button
                  :label="
                    appStore.lowPerformanceMode
                      ? 'Disable Low Performance Mode'
                      : 'Enable Low Performance Mode'
                  "
                  :small="true"
                  :hero="!appStore.lowPerformanceMode"
                  :error="appStore.lowPerformanceMode"
                  tooltip="If enabled, the application will run in low performance mode"
                  @click="setLowPerformanceModeSetting"
                />
              </div>
            </div>
          </Card>
          <Card additional-class="card--fit">
            <div class="settings__content">
              <h2 class="settings__title">Database</h2>
              <div class="settings__card-content settings__card-content--buttons">
                <Button
                  :label="
                    saveFaceTracking ? 'Disable Save Face Tracking' : 'Enable Save Face Tracking'
                  "
                  :small="true"
                  :hero="!saveFaceTracking"
                  :error="saveFaceTracking"
                  tooltip="If toggled face tracking should be saved or not"
                  @click="setSaveFaceTrackingSetting"
                />
                <Button
                  label="Delete Database"
                  :small="true"
                  :error="true"
                  tooltip="Will purge the database, you will keep your exported files"
                  @click="deleteDatabase"
                />
              </div>
            </div>
          </Card>
        </div>

        <Card>
          <div class="settings__content">
            <h2 class="settings__title">Updates</h2>
            <div class="settings__card-content">
              <p v-if="appVersion">Current version: {{ appVersion }}</p>
              <p>{{ updateStatus.message }}</p>
              <div class="settings__card-button-group settings__card-button-group--centered">
                <Button
                  :label="checkUpdateButtonLabel"
                  :small="true"
                  tooltip="Check for a newer version of ASM"
                  @click="handleCheckForUpdates"
                />
                <Button
                  v-if="updateStatus.state === 'downloaded'"
                  label="Install Update"
                  :small="true"
                  :hero="true"
                  tooltip="Back up saved data and install the downloaded update"
                  @click="handleInstallUpdate"
                />
              </div>
            </div>
          </div>
        </Card>

        <Card>
          <div class="settings__content">
            <h2 class="settings__title">Terms & Information</h2>
            <div class="settings__card-content">
              <div class="settings__card-button-group">
                <Button label="Terms of Service" :small="true" @click="openTerms" />
                <Button label="Privacy Policy" :small="true" @click="openPrivacy" />
              </div>
            </div>
          </div>
        </Card>
      </div>
    </component>
  </div>
</template>

<style lang="scss" scoped>
.settings {
  align-items: center;
  display: flex;
  flex-flow: column nowrap;
  gap: 36px;
  justify-content: center;
  padding-bottom: 22px;
  padding-top: 22px;
  width: 100%;

  &__wrapper {
    display: flex;
    flex-flow: column;
    gap: 28px;
    height: 100%;
    overflow: hidden;
    width: 100%;

    &--low-performance {
      overflow: auto;

      .settings__cards-row {
        flex-wrap: wrap;
      }
    }
  }

  &__content {
    display: flex;
    flex-flow: column;
    gap: 18px;
  }

  &__title {
    font-size: 1.1rem;
    font-weight: 600;
    margin: 0;
  }

  &__cards-row {
    display: flex;
    flex-flow: row;
    gap: 28px;
    justify-content: center;
    width: 100%;

    &--fit {
      height: fit-content;
    }
  }

  &__card-content {
    display: flex;
    flex-flow: column;
    gap: 16px;

    &--buttons {
      align-items: center;
    }
  }

  &__card-button-group {
    display: flex;
    flex-flow: row;
    gap: 8px;

    &--centered {
      justify-content: center;
    }
  }

  &__ports-inputs {
    display: flex;
    flex-flow: column;
    gap: 12px;
    width: 100%;
  }

  &__port-hint {
    font-size: 0.85rem;
    margin: 0;
    max-width: 520px;
    opacity: 0.75;
    text-align: center;
  }

  &__port-status {
    font-size: 0.9rem;
    font-weight: 600;
    margin: 0;
    max-width: 520px;
    text-align: center;
  }
}
</style>
