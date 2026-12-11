/**
The metronome's click: a short, bright tick with a little noise, like
tBand's, so the two count in alike. The accented one marks each bar.
*/
export const clickSound = (
  sampleRate: number,
  accent: boolean
): Float32Array => {
  const frequency = accent ? 2000 : 1400
  const length = Math.round(sampleRate * 0.03)
  const sound = new Float32Array(length)
  let seed = 7
  const noise = () => {
    // A small fixed-seed generator, so every click sounds the same.
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
    return (seed / 2_147_483_648) * 2 - 1
  }

  const attack = Math.max(1, Math.round(sampleRate * 0.0005))
  const tail = Math.max(1, Math.round(sampleRate * 0.003))
  for (let index = 0; index < length; index++) {
    const time = index / sampleRate
    let level =
      Math.exp(-time / 0.006) *
      (0.8 * Math.sin(2 * Math.PI * frequency * time) + 0.1 * noise())
    // Fade both edges so the click itself never clicks.
    level *= Math.min(1, index / attack, (length - 1 - index) / tail)
    sound[index] = level
  }

  return sound
}
