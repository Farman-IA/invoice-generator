import { describe, it, expect } from 'vitest'
import { computeClientHydration } from './clientHydration'
import { getDefaultClient } from './constants'
import type { ClientInfo, ClientRecord } from '@/types/invoice'

// Fiche carnet reproduisant le cas réel Cap Compétences : un ancien nom de
// contact était resté coincé dans le champ Service.
function makeCapRecord(): ClientRecord {
  return {
    ...getDefaultClient(),
    id: 'cap-1',
    companyName: 'Cap Compétences',
    contactName: 'Julien LEMENNAIS',
    department: 'Alexiane BELMOSTEFAOUI',
    address: '4 rue Frédéric-Guillaume Raiffeisen',
    postalCode: '67913',
    city: 'STRASBOURG CEDEX 9',
    siret: '12345678900011',
  }
}

// Facture en cours : nom tapé à la main, Contact et Service laissés vides.
function makeCurrent(overrides: Partial<ClientInfo> = {}): ClientInfo {
  return { ...getDefaultClient(), companyName: 'Cap Compétences', ...overrides }
}

describe('computeClientHydration — régression FAC-2026-259', () => {
  it('ne remplit JAMAIS en silence le Service ni le Contact', () => {
    const patch = computeClientHydration(makeCurrent(), makeCapRecord())
    expect(patch?.department).toBeUndefined()
    expect(patch?.contactName).toBeUndefined()
  })

  it('complète toujours la fiche entreprise (adresse, SIRET) quand elle est vide', () => {
    const patch = computeClientHydration(makeCurrent(), makeCapRecord())
    expect(patch).toMatchObject({
      address: '4 rue Frédéric-Guillaume Raiffeisen',
      postalCode: '67913',
      city: 'STRASBOURG CEDEX 9',
      siret: '12345678900011',
    })
  })

  it("n'écrase pas ce que l'utilisateur a déjà saisi sur la facture", () => {
    const patch = computeClientHydration(makeCurrent({ city: 'STRASBOURG' }), makeCapRecord())
    expect(patch?.city).toBeUndefined()
  })

  it('renvoie null si le client est inconnu du carnet', () => {
    expect(computeClientHydration(makeCurrent(), null)).toBeNull()
  })
})
