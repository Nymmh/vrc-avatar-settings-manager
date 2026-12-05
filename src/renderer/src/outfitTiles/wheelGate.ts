// Turns wheel events into single steps: one notch or one trackpad flick is one step.

export function wheelPixels(e: Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode'>): number {
  const d = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX
  return d * (e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1)
}

export function createWheelGate(
  threshold = 60,
  rest = 250
): (delta: number, now: number) => -1 | 0 | 1 {
  let sum = 0
  let last = -Infinity
  let until = -Infinity
  return (delta, now) => {
    if (!Number.isFinite(delta) || delta === 0) return 0
    if (now < until) {
      // small moves are the tail of the same flick: rest until they stop
      if (Math.abs(delta) < threshold) until = now + rest
      return 0
    }
    if (now - last > rest || Math.sign(delta) !== Math.sign(sum)) sum = 0
    last = now
    sum += delta
    if (Math.abs(sum) < threshold) return 0
    const step = sum > 0 ? 1 : -1
    sum = 0
    until = now + rest
    return step
  }
}
