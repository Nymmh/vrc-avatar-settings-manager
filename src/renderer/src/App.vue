<script setup lang="ts">
import { onMounted, onUnmounted, ref, toRaw } from 'vue'
import { useNotification } from '@kyvg/vue3-notification'
import Button from './components/Button.vue'
import Footer from './components/Footer.vue'
import InputCheckbox from './components/InputCheckbox.vue'
import InputSelect from './components/InputSelect.vue'
import InputText from './components/InputText.vue'
import LoadFile from './components/LoadFile.vue'
import Menu from './components/Menu.vue'
import Waiting from './components/Waiting.vue'
import Card from './components/Card.vue'
import PasteCode from './components/PasteCode.vue'
import AllData from './views/AllData.vue'
import Settings from './views/Settings.vue'
import Privacy from './views/Privacy.vue'
import Terms from './views/Terms.vue'
import { InputSelectInterface } from './types/InputSelectInterface'
import type { avatarConfigType } from '../../types/avatarConfigType'
import type { OSCStartupStatus } from '../../types/oscStartupStatus'
import { NotificationInterface } from './types/notificationInterface'
import { savedNamesType } from './types/savedNamesInterface'
import { appStorage } from './composables/appStorage'
import 'overlayscrollbars/overlayscrollbars.css'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'

const appStore = appStorage()
const { notify } = useNotification()

// Avatar state
const showAvatarFoundFileMsg = ref(false)
const avatarConfig = ref<avatarConfigType | null>(null)
const holdSaveName = ref(false)

// Save state
const saveName = ref('')
const saveNameError = ref('')
const saveMessage = ref('')
const saveSuccess = ref(false)
const NSFWValue = ref(false)
const NSFWError = ref('')

// Load/Apply state
const configSelectValue = ref('')
const configSelectOptions = ref<InputSelectInterface[]>([])

// IPC cleanup
let cleanupAvatarId: (() => void) | null = null
let cleanupFoundAvatarFile: (() => void) | null = null
let cleanupAvatarConfig: (() => void) | null = null
let cleanupSavedNames: (() => void) | null = null
let cleanupVRChatStatus: (() => void) | null = null
let cleanupOSCStartup: (() => void) | null = null
let lastOSCStartup: OSCStartupStatus | null = null
const oscStartupStatus = ref<OSCStartupStatus>({
  state: 'starting',
  attempt: 0,
  message: 'Starting OSC...'
})

const mainScrollOverlayProps = {
  element: 'div',
  defer: true,
  options: {
    scrollbars: {
      autoHide: 'move',
      autoHideDelay: 300,
      clickScroll: false
    },
    overflow: {
      x: 'hidden'
    },
    update: {
      debounce: [0, 200]
    }
  }
}

const resetVars = (): void => {
  saveMessage.value = ''
  saveSuccess.value = false
  saveNameError.value = ''
  NSFWError.value = ''
}

const pushNotification = (data: NotificationInterface): void => {
  notify({
    type: data.type,
    title: data.title,
    text: data.text || ''
  })
}

const getAvatarId = (): void => {
  cleanupAvatarId?.()
  cleanupAvatarId = window.avatarApi.avatarId((data) => {
    appStore.value.avatarId = ''
    saveName.value = ''
    holdSaveName.value = false
    resetVars()
    if (appStore.value.currentView === 'Waiting' && data.id) {
      appStore.value.currentView = 'Main'
    }
    appStore.value.avatarId = data.id
  })
}

const savedConfigs = async (): Promise<void> => {
  cleanupSavedNames?.()
  cleanupSavedNames = await window.avatarApi.savedNames((data: savedNamesType[]) => {
    configSelectOptions.value = data.map(({ id, name }) => ({
      label: name,
      value: id
    }))
  })
}

const refreshAvatarData = async (): Promise<void> => {
  const res = await window.avatarApi.refreshAvatarFile()
  appStore.value.avatarId = res.avatarId
}

const aviFileUpdate = (): void => {
  appStore.value.avatarFoundFile = false
  showAvatarFoundFileMsg.value = false
  if (!holdSaveName.value) saveName.value = ''
  resetVars()

  cleanupFoundAvatarFile?.()
  cleanupFoundAvatarFile = window.avatarApi.foundAvatarFile((data) => {
    appStore.value.avatarFoundFile = data.success
    showAvatarFoundFileMsg.value = true
  })
}

const aviConfig = (): void => {
  cleanupAvatarConfig?.()
  cleanupAvatarConfig = window.avatarApi.avatarConfig((data) => {
    resetVars()

    avatarConfig.value = data
    if (avatarConfig.value?.valuedParams) {
      avatarConfig.value.valuedParams = undefined
    }

    if (!holdSaveName.value) saveName.value = avatarConfig.value?.name || ''
  })
}

const handleSave = async (): Promise<void> => {
  resetVars()

  if (!saveName.value.trim()) {
    saveMessage.value = 'Enter a valid save name'

    pushNotification({
      type: 'error',
      title: 'Save Failed',
      text: 'Enter a valid save name'
    })
    return
  }

  if (!avatarConfig.value) {
    pushNotification({
      type: 'error',
      title: 'Save Failed',
      text: 'No avatar config found'
    })
    return
  }

  holdSaveName.value = true

  const res = await window.avatarApi.saveConfig(
    toRaw(avatarConfig.value),
    NSFWValue.value,
    saveName.value || ''
  )

  saveMessage.value = res?.message || ''
  saveSuccess.value = res?.success || false

  if (res?.message) {
    pushNotification({
      type: res?.success ? 'success' : 'error',
      title: res?.success ? 'Save Successful' : 'Save Failed',
      text: res.message
    })
  }

  if (res?.overwriteMessage) {
    pushNotification({
      type: res?.success ? 'success' : 'error',
      title: res?.success ? 'Save Successful' : 'Save Failed',
      text: res.overwriteMessage
    })
  }
}

const handleApply = async (): Promise<void> => {
  resetVars()
  saveName.value = ''

  const res = await window.avatarApi.applyConfig(Number(configSelectValue.value))

  pushNotification({
    type: res?.success ? 'success' : 'error',
    title: res?.success ? 'Apply Successful' : 'Apply Failed'
  })
}

const handleCopyCode = async (): Promise<void> => {
  const res = await window.avatarApi.copyConfigCode(Number(configSelectValue.value))

  pushNotification({
    type: res?.success ? 'success' : 'error',
    title: res?.success ? 'Copy Successful' : 'Copy Failed',
    text: res?.message || ''
  })
}

const handleSavedUpdated = async (): Promise<void> => {
  const res = await window.avatarApi.updateConfig(
    Number(configSelectValue.value),
    avatarConfig.value?.avatarId || 'Unknown',
    avatarConfig.value?.avatarName || 'Unknown',
    configSelectOptions.value.find((option) => option.value === Number(configSelectValue.value))
      ?.label || ''
  )

  if (!res.success) {
    pushNotification({
      type: 'error',
      title: 'Update Failed',
      text: res.message
    })
    return
  }

  pushNotification({
    type: 'success',
    title: 'Update Successful',
    text: res.message
  })
}

const copyAvatarId = async (): Promise<void> => {
  try {
    const res = await window.avatarApi.copyAvatarId()
    pushNotification({
      type: res.success ? 'success' : 'error',
      title: res.success ? 'Copy Successful' : 'Copy Failed',
      text: res.message || ''
    })
  } catch {
    pushNotification({ type: 'error', title: 'Copy Failed' })
  }
}

const handleDelete = async (): Promise<void> => {
  resetVars()
  saveName.value = ''

  const res = await window.avatarApi.deleteConfig(Number(configSelectValue.value))

  pushNotification({
    type: res?.success ? 'success' : 'error',
    title: res?.success ? 'Delete Successful' : 'Delete Failed',
    text: res?.message || ''
  })

  if (res?.success) {
    configSelectValue.value = ''
    savedConfigs()
  }
}

const handleInputUpdate = ({ id, value, checked }): void => {
  if (id == 'config-name-input') {
    saveName.value = value
  } else if (id == 'config-nsfw') {
    NSFWValue.value = checked
  } else if (id == 'select-config') {
    configSelectValue.value = value
  }
}

const clearAvatarData = (): void => {
  if (appStore.value.currentView === 'Main') appStore.value.currentView = 'Waiting'
  appStore.value.avatarId = ''
  appStore.value.avatarFoundFile = false
  showAvatarFoundFileMsg.value = false
  avatarConfig.value = null
  saveName.value = ''
  holdSaveName.value = false
  configSelectValue.value = ''
  resetVars()
}

const setupVRChatMonitor = (): void => {
  cleanupVRChatStatus?.()
  cleanupVRChatStatus = window.appApi.onVRChatStatusChanged((data) => {
    if (!data.isRunning) {
      clearAvatarData()

      pushNotification({
        type: 'warn',
        title: 'VRChat Closed'
      })
    } else {
      pushNotification({
        type: 'info',
        title: 'VRChat Started'
      })
    }
  })
}

const getLowPerformanceModeSetting = async (): Promise<void> => {
  const setting = await window.appApi.getLowPerformanceModeSetting()
  appStore.value.lowPerformanceMode = setting
}

onMounted(() => {
  cleanupOSCStartup = window.appApi.onOSCStartupStatus((status) => {
    const isSame =
      lastOSCStartup?.attempt === status.attempt && lastOSCStartup.state === status.state

    if (isSame && lastOSCStartup?.message === status.message) return

    lastOSCStartup = status
    oscStartupStatus.value = status

    if (isSame) return

    if (status.state === 'ready') {
      pushNotification({
        type: 'success',
        title: 'OSC Connected'
      })
      return
    }

    clearAvatarData()
    if (status.state === 'retrying' || status.state === 'failed') {
      pushNotification({
        type: 'error',
        title: 'OSC Connection Failed'
      })
    }
  })
  getLowPerformanceModeSetting()
  appStore.value.avatarId = ''
  appStore.value.avatarFoundFile = false
  showAvatarFoundFileMsg.value = false
  saveName.value = ''
  resetVars()
  getAvatarId()
  aviFileUpdate()
  savedConfigs()
  aviConfig()
  setupVRChatMonitor()
})
onUnmounted(() => {
  cleanupOSCStartup?.()
})
</script>

<template>
  <notifications class="notification" position="bottom left" />
  <Menu @notification="pushNotification" />
  <div :class="['main', { 'main--low-performance': appStore.lowPerformanceMode }]">
    <AllData v-if="appStore.currentView === 'AllData'" @notification="pushNotification" />
    <Waiting
      v-if="!appStore.avatarId && appStore.currentView === 'Waiting'"
      :status="oscStartupStatus"
    />
    <Settings v-if="appStore.currentView === 'Settings'" @notification="pushNotification" />
    <Privacy v-show="appStore.currentView === 'Privacy'" />
    <Terms v-show="appStore.currentView === 'Terms'" />
    <div
      v-show="appStore.currentView === 'Main' && oscStartupStatus.state === 'ready'"
      class="main__wrapper"
    >
      <div
        :class="['main__scroll', { 'main__scroll--low-performance': appStore.lowPerformanceMode }]"
      >
        <component
          :is="appStore.lowPerformanceMode ? 'div' : OverlayScrollbarsComponent"
          v-bind="appStore.lowPerformanceMode ? {} : mainScrollOverlayProps"
        >
          <div class="main__content">
            <Card>
              <div class="main__avatar-data">
                <div class="main__avatar-data-file">
                  <p
                    :class="['main__avatar-found', appStore.avatarFoundFile ? 'success' : 'failed']"
                  >
                    {{
                      appStore.avatarFoundFile ? 'Found avatar data' : 'Could not find avatar data'
                    }}
                  </p>
                  <div v-if="!appStore.avatarFoundFile" class="main__avatar-error">
                    <p>Change out of the current avatar to another avatar, then back.</p>
                    <p>
                      If you reset your avatar, it may take up to a minute for VRChat to regenerate
                      the avatar data.
                    </p>
                    <Button label="Refresh" @click="refreshAvatarData" />
                  </div>
                </div>
                <p v-if="appStore.avatarFoundFile" class="main__avatar-id">
                  Avatar ID: <span class="main__avatar-id__id">{{ appStore.avatarId }}</span>
                </p>
                <p v-if="avatarConfig?.name && appStore.avatarFoundFile" class="main__avatar-name">
                  Name: <span class="main__avatar-name__name">{{ avatarConfig?.name }}</span>
                </p>
                <div v-if="appStore.avatarFoundFile">
                  <Button label="Copy Avatar ID" @click="copyAvatarId" />
                </div>
              </div>
            </Card>
            <Card v-if="appStore.avatarFoundFile">
              <div class="main__buttons">
                <div class="main__save-wrapper">
                  <div class="main__save">
                    <InputText
                      id="config-name-input"
                      label="Save Name: "
                      :error="saveNameError"
                      :model-value="saveName"
                      @update:model-value="handleInputUpdate"
                    />
                    <InputCheckbox
                      id="config-nsfw"
                      label="NSFW"
                      :error="NSFWError"
                      :model-value="NSFWValue"
                      @update:model-value="handleInputUpdate"
                    />
                    <Button label="Save Config" :hero="true" @click="handleSave" />
                  </div>
                  <div v-if="saveMessage" class="main__file-saved">
                    <p :class="['main__file-saved', saveSuccess ? 'success' : 'failed']">
                      {{ saveMessage }}
                    </p>
                  </div>
                </div>
                <div v-if="configSelectOptions.length" class="main__saved-wrapper">
                  <div class="main__saved-current-avi">
                    <InputSelect
                      id="select-config"
                      label="Saved Configs: "
                      :model-value="configSelectValue"
                      :options="configSelectOptions"
                      @update:model-value="handleInputUpdate"
                    />
                  </div>
                  <div v-if="configSelectValue" class="main__apply-buttons">
                    <div class="main__apply-button">
                      <Button label="Apply" tooltip="Apply selected config" @click="handleApply" />
                    </div>
                    <div class="main__apply-button">
                      <Button
                        label="Copy Share Code"
                        tooltip="Copy config share code for these settings"
                        @click="handleCopyCode"
                      />
                    </div>
                    <div class="main__apply-button">
                      <Button
                        label="Update"
                        tooltip="Update selected config with current avatar settings"
                        :warning="true"
                        @click="handleSavedUpdated"
                      />
                    </div>
                    <div class="main__apply-button">
                      <Button
                        label="Delete"
                        tooltip="Delete selected config"
                        :error="true"
                        @click="handleDelete"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </Card>
            <Card v-if="appStore.avatarFoundFile">
              <PasteCode @notification="pushNotification" />
              <LoadFile
                :avatar-name="avatarConfig?.name"
                :show-id-mismatch="false"
                @notification="pushNotification"
              />
            </Card>
          </div>
        </component>
      </div>
    </div>
  </div>
  <Footer @notification="pushNotification" />
</template>

<style lang="scss">
@use './styles/global.scss';

.main {
  align-items: center;
  contain: layout style;
  display: flex;
  flex: 1;
  flex-flow: column;
  gap: 16px;
  justify-content: center;
  min-height: 0;
  overflow: hidden;
  padding-left: 16px;
  padding-right: 16px;
  pointer-events: auto;
  width: 100%;

  &__wrapper {
    height: 100%;
    width: 100%;
  }

  &__scroll {
    contain: layout;
    display: flex;
    flex-flow: column;
    gap: 28px;
    height: 100%;
    justify-content: center;
    overflow: hidden;
    width: 100%;

    &--low-performance {
      justify-content: flex-start !important;
      overflow: auto !important;
    }
  }

  &__content {
    align-items: center;
    display: flex;
    flex-flow: column nowrap;
    gap: 36px;
    justify-content: center;
    padding-bottom: 22px;
    padding-top: 22px;
    width: 100%;
  }

  &__avatar-error {
    align-items: center;
    display: flex;
    flex-flow: column;
    gap: 12px;
    justify-content: center;
  }

  &__avatar-data {
    align-items: center;
    display: flex;
    flex-flow: column;
    gap: 16px;
    justify-content: center;
    width: 100%;
  }

  &__avatar-data-file {
    align-items: center;
    display: flex;
    flex-flow: column;
    gap: 16px;
  }

  &__avatar-found {
    font-weight: 700;
  }

  &__avatar-id,
  &__avatar-name {
    &__id,
    &__name {
      font-weight: 700;
    }
  }

  &__buttons {
    align-items: center;
    display: flex;
    flex-flow: column;
    gap: 18px;
    width: 100%;
  }

  &__save-wrapper,
  &__saved-wrapper {
    align-items: center;
    display: flex;
    flex-direction: column;
    gap: 18px;
    width: 100%;
  }

  &__save {
    white-space: nowrap;
  }

  &__save,
  &__save-exists {
    align-items: center;
    display: flex;
    gap: 18px;
    justify-content: center;
  }

  &__apply-buttons {
    display: grid;
    gap: 18px;
    grid-template-columns: repeat(2, auto);
    justify-content: center;
  }

  &__apply-button {
    align-items: center;
    display: flex;
    justify-content: center;
  }

  &__file-saved {
    font-weight: 700;
  }
}

.notification {
  .vue-notification-template {
    font-size: 1rem;
  }

  .success {
    color: var(--color--primary-a1);
  }
}

.os-theme-dark {
  --os-handle-bg: linear-gradient(135deg, rgba(63, 81, 102, 0.4) 0%, rgba(47, 90, 145, 0.4) 100%);
  --os-handle-bg-hover: linear-gradient(
    135deg,
    rgba(63, 81, 102, 0.7) 0%,
    rgba(47, 90, 145, 0.7) 100%
  );
  --os-handle-bg-active: linear-gradient(
    135deg,
    rgba(63, 81, 102, 0.7) 0%,
    rgba(47, 90, 145, 0.7) 100%
  );
}

// Overrides
body:has(.main--low-performance) a {
  transition: none !important;
  will-change: unset !important;
}

body:has(.main--low-performance)::before {
  background: none !important;
}
</style>
