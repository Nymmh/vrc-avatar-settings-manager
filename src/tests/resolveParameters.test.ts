import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { resolveParameters, type OscConfig } from '../services/resolveParameters.ts'

const log = { warn: (): void => {} }

const osc = (...names: string[]): OscConfig => ({
  parameters: names.map((name) => ({
    name,
    input: { address: `/avatar/parameters/${name}`, type: 'Float' }
  }))
})

const resolve = (saved: valuedParamsInterface[], config: OscConfig): Record<string, unknown> =>
  Object.fromEntries(resolveParameters(saved, config, log).map((p) => [p.name, p.value]))

// An invented avatar whose VRCFury build lists an internal copy of a menu parameter
// (VF57_VF159_Cape/Glow) before the menu parameter itself (VF159_Cape/Glow).
const config = osc('VF57_VF159_Cape/Glow', 'VF159_Cape/Glow')

describe('resolveParameters with renumbered VRCFury parameters', () => {
  it('restores a renumbered menu parameter onto the menu parameter, not the internal copy', () => {
    assert.deepEqual(resolve([{ name: 'VF151_Cape/Glow', value: 0.5, type: 'f' }], config), {
      'VF159_Cape/Glow': 0.5
    })
  })

  it('restores the menu parameter and the internal copy separately when both were saved', () => {
    assert.deepEqual(
      resolve(
        [
          { name: 'VF53_VF151_Cape/Glow', value: 0.25, type: 'f' },
          { name: 'VF151_Cape/Glow', value: 0.5, type: 'f' }
        ],
        config
      ),
      { 'VF57_VF159_Cape/Glow': 0.25, 'VF159_Cape/Glow': 0.5 }
    )
  })
})
