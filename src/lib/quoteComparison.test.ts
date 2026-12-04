import { describe, it, expect } from 'vitest'
import { findQuoteByReference, reconcileWithQuote } from './quoteComparison'
import { validateParsedData } from './aiValidation'
import { buildItemsFromAI } from './applyAIData'
import { formatAppliedData } from './formatAppliedData'
import { calculateTotals, formatEuro } from './calculations'
import type { LineItem, ParsedInvoiceData, PriceMode, SavedQuote } from '@/types/invoice'

// Fabrique un devis enregistré minimal. Par défaut : le vrai devis
// DEV-2026-035 de la Ville de Metz (75 repas à 30 € TTC, TVA 10 %).
function makeQuote(items?: LineItem[], number = 'DEV-2026-035'): SavedQuote {
  return {
    id: 'q-1',
    status: 'brouillon',
    quote: {
      number,
      issueDate: '2026-11-20',
      validityDays: 30,
      validUntil: '2026-12-20',
      purchaseOrder: '',
      notes: '',
      items: items ?? [{
        id: 'l-1',
        description: 'Repas complets le 04/12/2026',
        unit: 'unité',
        quantity: 75,
        unitPrice: 27.27,
        unitPriceTTC: 30,
        vatRate: 10,
      }],
    },
  } as unknown as SavedQuote
}

// Proposition de l'IA lue sur le bon de commande 26BG90003 : 27,28 € HT
// (prix TTC du devis converti puis arrondi par la mairie).
function makeProposal(overrides: Partial<ParsedInvoiceData> = {}): ParsedInvoiceData {
  return {
    clientName: 'VILLE DE METZ',
    purchaseOrder: '26BG90003',
    quoteReference: 'DEV-2026-035',
    items: [{ description: 'Repas complets le 04/12/2026', quantity: 75, unitPrice: 27.28, vatRate: 10 }],
    ...overrides,
  }
}

// Total TTC tel qu'il sera sur la facture après « Appliquer »
function invoiceTotalTTC(data: ParsedInvoiceData, priceMode: PriceMode = 'ht'): number {
  return calculateTotals(buildItemsFromAI(data, priceMode)).totalTTC
}

describe('reconcileWithQuote — bon de commande Ville de Metz / devis DEV-2026-035', () => {
  it('reprend 30 € TTC du devis : 75 × 30 = 2 250,00 € (comme Pokky), et le dit', () => {
    const proposal = makeProposal()
    const { data, notice } = reconcileWithQuote(proposal, [makeQuote()], 'ht')

    expect(data.items[0]).toMatchObject({ quantity: 75, unitPrice: 27.27, unitPriceTTC: 30 })
    expect(invoiceTotalTTC(data)).toBe(2250)
    expect(notice).toContain('💡 Prix repris du devis DEV-2026-035')
    expect(notice).toContain('30,00 € TTC comme sur le devis (le document indique 27,28 € HT')
    expect(notice).toContain(`Total : ${formatEuro(2250)} € TTC, comme le devis`)
    expect(notice).toContain(`on serait à ${formatEuro(2250.6)} €`)
    // Même quantité, même total : ni quantité ni alerte
    expect(notice).not.toContain('quantité')
    expect(notice).not.toContain('⚠️')
    // La proposition d'origine n'est pas modifiée en place
    expect(proposal.items[0].unitPriceTTC).toBeUndefined()
  })

  it('même résultat quand la facture est saisie en TTC', () => {
    const { data } = reconcileWithQuote(makeProposal(), [makeQuote()], 'ttc')
    expect(invoiceTotalTTC(data, 'ttc')).toBe(2250)
  })

  it('76 repas : prix du devis repris, mais alerte sur la quantité et le total', () => {
    const proposal = makeProposal({
      items: [{ description: 'Repas complets le 04/12/2026', quantity: 76, unitPrice: 27.28, vatRate: 10 }],
    })
    const { data, notice } = reconcileWithQuote(proposal, [makeQuote()], 'ht')

    expect(data.items[0]).toMatchObject({ quantity: 76, unitPriceTTC: 30 })
    expect(invoiceTotalTTC(data)).toBe(2280)
    expect(notice).toContain('quantité : 76 ici, 75 sur le devis')
    expect(notice).toContain(`⚠️ Le total reste différent du devis DEV-2026-035 (${formatEuro(2250)} € TTC)`)
  })

  it('vrai changement de prix (25 € HT) : garde le document et alerte', () => {
    const proposal = makeProposal({
      items: [{ description: 'Repas complets le 04/12/2026', quantity: 75, unitPrice: 25, vatRate: 10 }],
    })
    const { data, notice } = reconcileWithQuote(proposal, [makeQuote()], 'ht')

    expect(data).toBe(proposal)
    expect(notice).toContain(`${formatEuro(2062.5)} € TTC (c'est ce qui sera appliqué)`)
    expect(notice).toContain(`Devis DEV-2026-035 : ${formatEuro(2250)} € TTC`)
    expect(notice).not.toContain('💡')
  })

  it('retrouve le devis même écrit autrement (« dev 2026 035 »)', () => {
    expect(findQuoteByReference('dev 2026 035', [makeQuote()])?.quote.number).toBe('DEV-2026-035')
    expect(findQuoteByReference('', [makeQuote()])).toBeNull()
  })

  it('ne touche à rien sans devis cité, ou si le devis n\'est pas dans l\'appli', () => {
    const noRef = makeProposal({ quoteReference: undefined })
    const unknown = makeProposal({ quoteReference: 'DEV-2026-999' })
    expect(reconcileWithQuote(noRef, [makeQuote()], 'ht')).toEqual({ data: noRef, notice: null })
    expect(reconcileWithQuote(unknown, [makeQuote()], 'ht')).toEqual({ data: unknown, notice: null })
  })

  it('ne dit rien quand le document a déjà 75 × 30 € TTC', () => {
    const proposal = makeProposal({
      items: [{ description: 'Repas complets le 04/12/2026', quantity: 75, unitPrice: 27.27, unitPriceTTC: 30, vatRate: 10 }],
    })
    expect(reconcileWithQuote(proposal, [makeQuote()], 'ht')).toEqual({ data: proposal, notice: null })
  })

  it('devis saisi en HT : montre les deux totaux sans inventer d\'arrondi', () => {
    const quoteHT = makeQuote([{
      id: 'l-1', description: 'Formation', unit: 'unité', quantity: 2, unitPrice: 500, vatRate: 20,
    }])
    const proposal = makeProposal({
      items: [{ description: 'Formation', quantity: 3, unitPrice: 500, vatRate: 20 }],
    })
    const { data, notice } = reconcileWithQuote(proposal, [quoteHT], 'ht')

    expect(data).toBe(proposal)
    expect(notice).toContain(formatEuro(1800))
    expect(notice).toContain(formatEuro(1200))
    expect(notice).not.toContain('💡')
  })
})

describe('quoteReference — de la réponse brute de l\'IA jusqu\'à la proposition', () => {
  it('lit le bon de commande 26BG90003 et finit à 2 250,00 € avec le prix du devis', () => {
    // Réponse brute telle que l'IA la renvoie pour le bon de commande 26BG90003
    const raw = validateParsedData({
      clientName: 'VILLE DE METZ',
      purchaseOrder: '26BG90003',
      quoteReference: ' DEV-2026-035 ',
      items: [{ description: 'Repas complets le 04/12/2026', quantity: 75, amount: 27.28, amountKind: 'unit_ht', vatRate: 10 }],
    }, 'ht')

    expect(raw?.quoteReference).toBe('DEV-2026-035')
    // L'IA recopie fidèlement le document ; c'est le code qui reprend le devis
    expect(raw?.items[0].unitPrice).toBe(27.28)
    const { data } = reconcileWithQuote(raw!, [makeQuote()], 'ht')
    expect(invoiceTotalTTC(data)).toBe(2250)
    // Le récapitulatif du chat montre le prix repris et la référence
    expect(formatAppliedData(data)).toContain('75 × Repas complets le 04/12/2026 — 30.00€ TTC')
    expect(formatAppliedData(data)).toContain('Devis cité : DEV-2026-035')
  })

  it('référence vide ou nulle (OpenAI renvoie null) → absente', () => {
    const base = { clientName: 'VILLE DE METZ', items: [] }
    expect(validateParsedData({ ...base, quoteReference: null }, 'ht')?.quoteReference).toBeUndefined()
    expect(validateParsedData({ ...base, quoteReference: '  ' }, 'ht')?.quoteReference).toBeUndefined()
  })
})
