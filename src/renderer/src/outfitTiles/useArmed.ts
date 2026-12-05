// Two-step Update and Delete: the first click arms for three seconds, the second one counts. Its press
// has to begin a moment after the arming, so a nervous double-click does not confirm.
import { onBeforeUnmount, shallowRef, type ShallowRef } from 'vue'
import type { ArmAction, TileOutfit } from './types'

// the uqid is kept too: ids can be reused, and a confirm must never hit another outfit
export interface Armed {
  id: number
  uqid: string
  action: ArmAction
}

const SOONEST = 300

export function useArmed(ms = 3000): {
  armed: ShallowRef<Armed | null>
  confirm: (o: TileOutfit, action: ArmAction, pressedAt: number) => boolean
  disarm: () => void
} {
  const armed = shallowRef<Armed | null>(null)
  let armedAt = 0
  let timer: ReturnType<typeof setTimeout> | null = null

  function set(a: Armed | null): void {
    if (timer !== null) clearTimeout(timer)
    timer = a ? setTimeout(disarm, ms) : null
    armed.value = a
  }

  function disarm(): void {
    set(null)
  }

  // true when this is the second click on the same action of the same outfit
  function confirm(o: TileOutfit, action: ArmAction, pressedAt: number): boolean {
    const a = armed.value
    const second = !!a && a.id === o.id && a.uqid === o.uqid && a.action === action
    if (second && pressedAt - armedAt < SOONEST) return false // too soon: ignored, still armed
    if (!second) armedAt = performance.now()
    set(second ? null : { id: o.id, uqid: o.uqid, action })
    return second
  }

  onBeforeUnmount(disarm)
  return { armed, confirm, disarm }
}
