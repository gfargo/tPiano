import type { Clock, Sink, Timers } from '@gfargo/tsoundkit/stream'

/**
A clock that only moves when a test says so, and timers that never fire on
their own: tests call `pump()` themselves.
*/
export class FakeTime {
  time = 0
  readonly clock: Clock = () => this.time
  readonly timers: Timers = {
    set: () => 0,
    clear() {
      // Nothing to clear.
    },
    repeat: () => 0,
    clearRepeat() {
      // Nothing to clear.
    },
  }
}

/**
A sink that keeps everything written to it, as stereo float frames.
*/
export class RecordingSink implements Sink {
  readonly left: number[] = []
  readonly right: number[] = []
  closed = false
  finished = false

  write(chunk: Uint8Array): boolean {
    const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength)
    for (let offset = 0; offset + 3 < chunk.byteLength; offset += 4) {
      this.left.push(view.getInt16(offset, true) / 32_767)
      this.right.push(view.getInt16(offset + 2, true) / 32_767)
    }

    return true
  }

  onDrain(): void {
    // Never blocks.
  }

  close(): void {
    this.closed = true
  }

  finish(): void {
    this.finished = true
  }

  /**
  Left plus right: one level per frame, whatever the pan.
  */
  get mono(): number[] {
    return this.left.map((value, index) => value + this.right[index]!)
  }
}

/**
A loud sine wave: the worst case for clicks, since cutting it off anywhere
but a zero crossing jumps.
*/
export const sine = (
  frequency: number,
  seconds: number,
  sampleRate: number,
  level = 0.8
): Float32Array =>
  Float32Array.from(
    { length: Math.round(seconds * sampleRate) },
    (_, index) =>
      level * Math.sin((2 * Math.PI * frequency * index) / sampleRate)
  )

/**
The biggest jump between neighbouring samples: a click shows up as a jump
far bigger than the sound itself ever makes.
*/
export const biggestJump = (samples: ArrayLike<number>): number => {
  let biggest = 0
  for (let index = 1; index < samples.length; index++) {
    biggest = Math.max(biggest, Math.abs(samples[index]! - samples[index - 1]!))
  }

  return biggest
}
