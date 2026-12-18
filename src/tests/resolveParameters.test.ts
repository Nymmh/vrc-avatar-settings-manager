import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { resolveParameters } from '../services/resolveParameters.ts'
import type { OscConfig } from '../types/parameterResolution.ts'

function createTestLogger(): { warnings: string[]; warn: (message: string) => void } {
  const warnings: string[] = []
  return {
    warnings,
    warn: (message: string): void => {
      warnings.push(message)
    }
  }
}

const osc = (...names: string[]): OscConfig => ({
  parameters: names.map((name) => ({
    name,
    input: { address: `/avatar/parameters/${name}`, type: 'Float' }
  }))
})

function resolveEntries(
  saved: valuedParamsInterface[],
  oscConfig: OscConfig
): { entries: valuedParamsInterface[]; values: Record<string, unknown>; warnings: string[] } {
  const log = createTestLogger()
  const entries = resolveParameters(saved, oscConfig, log)
  const values: Record<string, unknown> = {}

  for (const entry of entries) {
    assert.ok(typeof entry.name === 'string', 'resolved parameter must have a string name')
    assert.equal(entry.nameFormat, 'exact')
    assert.equal(
      Object.prototype.hasOwnProperty.call(values, entry.name),
      false,
      `duplicate resolved parameter name: ${entry.name}`
    )
    values[entry.name] = entry.value
  }

  return { entries, values, warnings: log.warnings }
}

// An invented avatar whose VRCFury build lists an internal copy of a menu parameter
// (VF57_VF159_Cape/Glow) before the menu parameter itself (VF159_Cape/Glow).
const config = osc('VF57_VF159_Cape/Glow', 'VF159_Cape/Glow')

describe('resolveParameters with renumbered VRCFury parameters', () => {
  it('restores a renumbered menu parameter onto the menu parameter, not the internal copy', () => {
    const result = resolveEntries([{ name: 'VF151_Cape/Glow', value: 0.5, type: 'f' }], config)
    assert.deepEqual(result.values, { 'VF159_Cape/Glow': 0.5 })
    assert.deepEqual(result.warnings, [])
  })

  it('restores a saved copy in all six orders when another nested control shares its suffix', () => {
    const menu = 'VF159_Cape/Glow'
    const copy = 'VF57_' + menu
    const other = 'VF20_VF21_Cape/Glow'
    const saved = [{ name: 'VF57_VF151_Cape/Glow', value: 0.25 }]

    for (const order of [
      [menu, copy, other],
      [menu, other, copy],
      [copy, menu, other],
      [copy, other, menu],
      [other, menu, copy],
      [other, copy, menu]
    ]) {
      const result = resolveEntries(saved, osc(...order))
      assert.deepEqual(result.values, { [copy]: 0.25 }, order.join(', '))
      assert.deepEqual(result.warnings, [], order.join(', '))
    }
  })

  it('restores the menu parameter and the internal copy separately when both were saved', () => {
    const result = resolveEntries(
      [
        { name: 'VF53_VF151_Cape/Glow', value: 0.25, type: 'f' },
        { name: 'VF151_Cape/Glow', value: 0.5, type: 'f' }
      ],
      config
    )
    assert.deepEqual(result.values, { 'VF57_VF159_Cape/Glow': 0.25, 'VF159_Cape/Glow': 0.5 })
    assert.deepEqual(result.warnings, [])
  })

  it('pairs legacy-spelled menu and copy entries across renumbered targets', () => {
    const oscConfig = osc('VF57_VF159_Cape Glow', 'VF159_Cape Glow')
    const result = resolveEntries(
      [
        { name: 'VF53_VF151_Cape_Glow', value: 0.25 },
        { name: 'VF151_Cape Glow', value: 0.5 }
      ],
      oscConfig
    )
    assert.deepEqual(result.values, { 'VF57_VF159_Cape Glow': 0.25, 'VF159_Cape Glow': 0.5 })
    assert.deepEqual(result.warnings, [])
  })

  it('uses an anchored companion to disambiguate a renumbered copy among sibling pairs', () => {
    const oscConfig = osc(
      'VF57_VF159_Cape/Glow',
      'VF159_Cape/Glow',
      'VF80_VF200_Cape/Glow',
      'VF200_Cape/Glow'
    )
    const result = resolveEntries(
      [
        { name: 'VF53_VF159_Cape/Glow', value: 0.25 },
        { name: 'VF159_Cape/Glow', value: 0.5 }
      ],
      oscConfig
    )
    assert.deepEqual(result.values, { 'VF57_VF159_Cape/Glow': 0.25, 'VF159_Cape/Glow': 0.5 })
    assert.deepEqual(result.warnings, [])
  })

  it('keeps direct match separate when exact and legacy saved entries share a name', () => {
    const oscConfig = osc('Cape Glow', 'VF10_Cape_Glow')
    const saved: valuedParamsInterface[] = [
      { name: 'Cape_Glow', value: 0.25 },
      { name: 'Cape_Glow', nameFormat: 'exact', value: 0.75 }
    ]

    const result = resolveEntries(saved, oscConfig)
    assert.deepEqual(result.values, {
      'Cape Glow': 0.25,
      VF10_Cape_Glow: 0.75
    })
    assert.deepEqual(result.warnings, [])
  })

  it('does not let a suffix fallback overwrite a valued direct match', () => {
    const oscConfig = osc('VF159_Cape/Glow')
    const saved: valuedParamsInterface[] = [
      { name: 'VF151_Cape/Glow', value: 0.25 },
      { name: 'VF159_Cape/Glow', value: 0.75 }
    ]

    const result = resolveEntries(saved, oscConfig)
    assert.deepEqual(result.values, { 'VF159_Cape/Glow': 0.75 })
    assert.deepEqual(result.warnings, [])
  })

  it('replaces a valueless direct match with a valued suffix fallback in Pass 4', () => {
    const oscConfig = osc('VF159_Cape/Glow')
    const saved: valuedParamsInterface[] = [
      { name: 'VF159_Cape/Glow', value: undefined },
      { name: 'VF151_Cape/Glow', value: 0.6 }
    ]

    const result = resolveEntries(saved, oscConfig)
    assert.deepEqual(result.values, { 'VF159_Cape/Glow': 0.6 })
    assert.deepEqual(result.warnings, [])
  })

  it('lets an exact-name match replace an earlier legacy direct match in Pass 4', () => {
    const oscConfig = osc('Cape Glow')
    const saved: valuedParamsInterface[] = [
      { name: 'Cape_Glow', value: 0.25 },
      { name: 'Cape Glow', nameFormat: 'exact', value: 0.75 }
    ]

    const result = resolveEntries(saved, oscConfig)
    assert.deepEqual(result.values, { 'Cape Glow': 0.75 })
    assert.deepEqual(result.warnings, [])
  })

  it('ignores a valueless duplicate when another entry claims the same address', () => {
    const oscConfig = osc('VF159_Cape/Glow')
    const saved: valuedParamsInterface[] = [
      { name: 'VF151_Cape/Glow', value: undefined },
      { name: 'VF159_Cape/Glow', value: 0.5 }
    ]

    const result = resolveEntries(saved, oscConfig)
    assert.deepEqual(result.values, { 'VF159_Cape/Glow': 0.5 })
    assert.deepEqual(result.warnings, [])
  })

  it('prefers the writable candidate when a read-only entry shares the suffix', () => {
    const oscConfig: OscConfig = {
      parameters: [
        {
          name: 'VF10_Cape/Glow',
          output: { address: '/avatar/parameters/VF10_Cape/Glow', type: 'Float' }
        },
        {
          name: 'VF159_Cape/Glow',
          input: { address: '/avatar/parameters/VF159_Cape/Glow', type: 'Float' }
        }
      ]
    }

    const result = resolveEntries([{ name: 'VF151_Cape/Glow', value: 0.5 }], oscConfig)
    assert.deepEqual(result.values, { 'VF159_Cape/Glow': 0.5 })
    assert.deepEqual(result.warnings, [])
  })

  it('matches hashed VRCFury parameters in Pass 3 and skips addresses already claimed', () => {
    const oscConfig = osc('VF159_Cape/Glow', 'VF200_Hat/Toggle')
    const saved: valuedParamsInterface[] = [
      { name: 'VF159_Cape/Glow', value: 0.9 },
      { name: 'VF_AbCd1234_Cape/Glow', value: 0.1 },
      { name: 'VF_AbCd1234_Hat/Toggle', value: 1 }
    ]

    const result = resolveEntries(saved, oscConfig)
    assert.deepEqual(result.values, {
      'VF159_Cape/Glow': 0.9,
      'VF200_Hat/Toggle': 1
    })
    assert.deepEqual(result.warnings, [])
  })

  it('warns and keeps the first mapping when distinct names share an OSC address', () => {
    const oscConfig: OscConfig = {
      parameters: [
        {
          name: 'ParamA',
          input: { address: '/avatar/parameters/Shared', type: 'Float' }
        },
        {
          name: 'ParamB',
          input: { address: '/avatar/parameters/Shared', type: 'Float' }
        }
      ]
    }

    const result = resolveEntries(
      [
        { name: 'ParamA', value: 0.25 },
        { name: 'ParamB', value: 0.75 }
      ],
      oscConfig
    )
    assert.deepEqual(result.values, { ParamA: 0.25 })
    assert.equal(result.warnings.length, 1)
    assert.match(result.warnings[0], /Multiple saved parameters resolve to: ParamB/)
  })

  it('normalizes Bool/Int types, treats null as undefined, and skips invalid entries with a warning', () => {
    const oscConfig: OscConfig = {
      parameters: [
        { name: 'Toggle', input: { address: '/avatar/parameters/Toggle', type: 'Bool' } },
        { name: 'Mode', input: { address: '/avatar/parameters/Mode', type: 'Int' } },
        { name: 'Empty', input: { address: '/avatar/parameters/Empty', type: 'Float' } }
      ]
    }

    const saved = [
      null as unknown as valuedParamsInterface,
      { name: 'Toggle', value: true },
      { name: 'Mode', value: 3 },
      { name: 'Empty', value: null as unknown as number }
    ]

    const result = resolveEntries(saved, oscConfig)
    assert.deepEqual(result.entries, [
      {
        name: 'Toggle',
        nameFormat: 'exact',
        value: 1,
        type: 'i',
        address: '/avatar/parameters/Toggle'
      },
      {
        name: 'Mode',
        nameFormat: 'exact',
        value: 3,
        type: 'i',
        address: '/avatar/parameters/Mode'
      },
      {
        name: 'Empty',
        nameFormat: 'exact',
        value: undefined,
        type: 'f',
        address: '/avatar/parameters/Empty'
      }
    ])
    assert.equal(result.warnings.length, 1)
    assert.match(result.warnings[0], /Invalid saved parameter at idx 0/)
  })
})
