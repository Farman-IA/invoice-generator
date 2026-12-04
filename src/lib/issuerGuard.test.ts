import { describe, it, expect } from 'vitest'
import { removeIssuerFromClient } from './issuerGuard'
import { mergeClientFromAI } from './applyAIData'
import { buildSystemPrompt } from './aiPrompt'
import { renderRecurringClients } from './aiRecurringClients'
import { getDefaultIssuer } from './constants'
import type { ClientRecord, IssuerProfile, ParsedInvoiceData } from '@/types/invoice'

// Notre entreprise, telle qu'enregistrée dans l'appli (profil émetteur)
const issuer: IssuerProfile = {
  ...getDefaultIssuer(),
  companyName: 'Restaurant Garden Golf de Metz Technopôle',
  address: '3 Rue Félix Savart',
  postalCode: '57070',
  city: 'METZ',
  siret: '49301967300018',
  siren: '',
  tvaNumber: 'FR 24493019673',
}

// Fiche carnet VILLE DE METZ telle qu'enregistrée (lue dans l'appli le 04/12/2026)
const carnetMetz: ClientRecord = {
  id: 'c-metz', companyName: 'VILLE DE METZ', department: '', contactName: 'Isabelle SOUDIER-SPETZ',
  legalForm: '', address: "1 PLACE D'ARMES", addressLine2: '', postalCode: '57036', city: 'METZ',
  phone: '', email: '', website: '', siret: '21570463600012', siren: '', apeNaf: '',
  tvaNumber: 'FR51215704636', codeService: 'CH9',
}

// Ce que l'IA renverrait si elle prenait le bloc fournisseur du bon de commande 26BG90003
function poWithSupplierBlock(): ParsedInvoiceData {
  return {
    clientName: 'Ville de Metz',
    clientAddress: '3 RUE FELIX SAVART',
    clientPostalCode: '57070',
    clientCity: 'METZ',
    clientSiret: '49301967300018',
    clientTvaNumber: 'FR51215704636',
    contactName: 'Lydie REPELOWICZ',
    codeService: 'BG9',
    purchaseOrder: '26BG90003',
    quoteReference: 'DEV-2026-035',
    items: [{ description: 'Menu complet pour 75 personnes', quantity: 75, unitPrice: 27.28, vatRate: 10 }],
  }
}

describe('removeIssuerFromClient — nos coordonnées ne deviennent jamais celles du client', () => {
  it('bon de commande 26BG90003 : écarte notre SIRET et notre adresse, garde la TVA de la mairie', () => {
    const input = poWithSupplierBlock()
    const { data, notice } = removeIssuerFromClient(input, issuer)

    expect(data.clientSiret).toBeUndefined()
    expect(data.clientAddress).toBeUndefined()
    expect(data.clientPostalCode).toBeUndefined()
    expect(data.clientCity).toBeUndefined()
    // La TVA FR51215704636 est celle de la mairie : elle reste
    expect(data.clientTvaNumber).toBe('FR51215704636')
    // Le reste de la proposition est intact
    expect(data.codeService).toBe('BG9')
    expect(data.contactName).toBe('Lydie REPELOWICZ')
    expect(data.items).toEqual(input.items)
    // Jamais en silence : le chat dit ce qui a été écarté
    expect(notice).toContain('🛡️')
    expect(notice).toContain('SIRET 49301967300018')
    expect(notice).toContain('3 RUE FELIX SAVART')
    // La proposition d'origine n'est pas modifiée
    expect(input.clientSiret).toBe('49301967300018')
  })

  it('fusion avec le carnet : la facture garde l\'adresse et le SIRET de la mairie', () => {
    const { data } = removeIssuerFromClient(poWithSupplierBlock(), issuer)
    const client = mergeClientFromAI(data, true, () => [carnetMetz])

    expect(client?.address).toBe("1 PLACE D'ARMES")
    expect(client?.postalCode).toBe('57036')
    expect(client?.siret).toBe('21570463600012')
    expect(client?.codeService).toBe('BG9')
    expect(client?.contactName).toBe('Lydie REPELOWICZ')
  })

  it('rien à écarter : proposition inchangée, aucun texte', () => {
    const input: ParsedInvoiceData = {
      clientName: 'Ville de Metz',
      clientSiret: '21570463600012',
      clientAddress: "1 place d'Armes",
      items: [],
    }
    const result = removeIssuerFromClient(input, issuer)
    expect(result.data).toBe(input)
    expect(result.notice).toBeNull()
  })

  it('reconnaît notre TVA et notre SIREN même écrits autrement', () => {
    const input: ParsedInvoiceData = {
      clientName: 'Ville de Metz',
      clientTvaNumber: 'FR24 493 019 673',
      clientSiren: '493 019 673',
      items: [],
    }
    const { data, notice } = removeIssuerFromClient(input, issuer)
    expect(data.clientTvaNumber).toBeUndefined()
    expect(data.clientSiren).toBeUndefined()
    expect(notice).toContain('TVA FR24 493 019 673')
    expect(notice).toContain('SIREN 493 019 673')
  })

  it('reconnaît notre adresse sans accents ni majuscules', () => {
    const input: ParsedInvoiceData = { clientName: 'X', clientAddress: '3, rue Felix-Savart', clientCity: 'METZ', items: [] }
    const { data } = removeIssuerFromClient(input, issuer)
    expect(data.clientAddress).toBeUndefined()
    expect(data.clientCity).toBeUndefined()
  })

  it('profil émetteur absent ou vide : ne touche à rien', () => {
    const input = poWithSupplierBlock()
    expect(removeIssuerFromClient(input, null)).toEqual({ data: input, notice: null })
    expect(removeIssuerFromClient(input, getDefaultIssuer())).toEqual({ data: input, notice: null })
  })
})

describe('Consignes IA — bon de commande', () => {
  it('le prompt interdit de prendre le bloc fournisseur comme client', () => {
    const prompt = buildSystemPrompt('ht')
    expect(prompt).toContain('le fournisseur, c\'est l\'entreprise pour qui tu travailles')
    expect(prompt).toContain('« Vos références »')
  })

  it('la fiche Ville de Metz prend le code service et le contact du bon de commande', () => {
    const fiches = renderRecurringClients()
    expect(fiches).toContain('### Ville de Metz')
    expect(fiches).toContain('codeService : TOUJOURS le « Service émetteur »')
    expect(fiches).toContain('contactName : la « Personne à contacter »')
  })
})
