export const lifecycleAdvice = {
  components: 'Repair or reinstall ASM if an application component is missing.',
  storage: 'Check that your Documents folder is available and writable.',
  database:
    'Check access to your AppData folder. Use a newer ASM version if available. If the component cannot be loaded, you may have to repair or reinstall.',
  window: 'Repair or reinstall ASM if the app window wont load',
  OSC: 'Check the meow.log for the connection details and errors'
} as const

export type lifecycleCategory = keyof typeof lifecycleAdvice
