import { describe, it, expect } from 'vitest'
import { fitWithin, shrinkImageForClaude, CLAUDE_IMAGE_MAX_BYTES } from './imageForClaude'

describe('Réduction des photos pour Claude', () => {
  it('ramène le grand côté à 2 576 px en gardant les proportions', () => {
    expect(fitWithin(4032, 3024, 2576)).toEqual({ width: 2576, height: 1932 }) // photo de téléphone
    expect(fitWithin(3024, 4032, 2576)).toEqual({ width: 1932, height: 2576 }) // même photo, en portrait
  })

  it('n\'agrandit jamais une petite image', () => {
    expect(fitWithin(800, 600, 2576)).toEqual({ width: 800, height: 600 })
  })

  it('une image assez légère part telle quelle, sans être retouchée', async () => {
    const small = new File([new Uint8Array(1000)], 'bc.png', { type: 'image/png' })
    expect(small.size).toBeLessThan(CLAUDE_IMAGE_MAX_BYTES)
    expect(await shrinkImageForClaude(small)).toBe(small)
  })
})
