import { describe, it, expect } from 'vitest'
import { buildQuoteMismatchNotice, findQuoteByReference } from './quoteComparison'
import { validateParsedData } from './aiValidation'
import { formatAppliedData } from './formatAppliedData'
import { formatEuro } from './calculations'
import type { LineItem, ParsedInvoiceData, SavedQuote } from '@/types/invoice'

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

describe('buildQuoteMismatchNotice — écart bon de commande / devis (Ville de Metz)', () => {
  it('prévient que le bon de commande donne 2 250,60 € et le devis 2 250,00 €', () => {
    const notice = buildQuoteMismatchNotice(makeProposal(), [makeQuote()], 'ht')

    expect(notice).not.toBeNull()
    expect(notice).toContain(`${formatEuro(2250.6)} € TTC (c'est ce qui sera appliqué)`)
    expect(notice).toContain(`Devis DEV-2026-035 : ${formatEuro(2250)} € TTC`)
    expect(notice).toContain('27,28 € HT ici, 30,00 € TTC sur le devis')
    expect(notice).toContain('« prends 30,00 € TTC comme sur le devis »')
    // Même quantité : aucune mention de quantité
    expect(notice).not.toContain('quantité')
  })

  it('signale aussi une quantité différente du devis (cas des 76 repas)', () => {
    const proposal = makeProposal({
      items: [{ description: 'Repas complets le 04/12/2026', quantity: 76, unitPrice: 27.28, vatRate: 10 }],
    })
    const notice = buildQuoteMismatchNotice(proposal, [makeQuote()], 'ht')

    expect(notice).toContain(formatEuro(2280.61))
    expect(notice).toContain('quantité : 76 ici, 75 sur le devis')
  })

  it('retrouve le devis même écrit autrement (« dev 2026 035 »)', () => {
    expect(findQuoteByReference('dev 2026 035', [makeQuote()])?.quote.number).toBe('DEV-2026-035')
    expect(findQuoteByReference('', [makeQuote()])).toBeNull()
  })

  it('ne dit rien sans devis cité, ou si le devis n\'est pas dans l\'appli', () => {
    expect(buildQuoteMismatchNotice(makeProposal({ quoteReference: undefined }), [makeQuote()], 'ht')).toBeNull()
    expect(buildQuoteMismatchNotice(makeProposal({ quoteReference: 'DEV-2026-999' }), [makeQuote()], 'ht')).toBeNull()
  })

  it('ne dit rien quand les totaux sont identiques (75 × 30 € TTC = 2 250,00 €)', () => {
    const proposal = makeProposal({
      items: [{ description: 'Repas complets le 04/12/2026', quantity: 75, unitPrice: 27.27, unitPriceTTC: 30, vatRate: 10 }],
    })
    expect(buildQuoteMismatchNotice(proposal, [makeQuote()], 'ht')).toBeNull()
  })

  it('devis saisi en HT : montre les totaux sans inventer d\'arrondi', () => {
    const quoteHT = makeQuote([{
      id: 'l-1', description: 'Formation', unit: 'unité', quantity: 2, unitPrice: 500, vatRate: 20,
    }])
    const proposal = makeProposal({
      items: [{ description: 'Formation', quantity: 3, unitPrice: 500, vatRate: 20 }],
    })
    const notice = buildQuoteMismatchNotice(proposal, [quoteHT], 'ht')

    expect(notice).toContain(formatEuro(1800))
    expect(notice).toContain(formatEuro(1200))
    expect(notice).not.toContain('Prix «')
    expect(notice).not.toContain('Pour suivre le devis')
  })
})

describe('quoteReference — de la réponse brute de l\'IA jusqu\'à l\'alerte', () => {
  it('lit la référence, garde le prix du bon de commande et déclenche l\'alerte', () => {
    // Réponse brute telle que l'IA la renvoie pour le bon de commande 26BG90003
    const data = validateParsedData({
      clientName: 'VILLE DE METZ',
      purchaseOrder: '26BG90003',
      quoteReference: ' DEV-2026-035 ',
      items: [{ description: 'Repas complets le 04/12/2026', quantity: 75, amount: 27.28, amountKind: 'unit_ht', vatRate: 10 }],
    }, 'ht')

    expect(data?.quoteReference).toBe('DEV-2026-035')
    // Décision 04/12/2026 : le prix du document n'est JAMAIS remplacé
    expect(data?.items[0].unitPrice).toBe(27.28)
    expect(data?.items[0].unitPriceTTC).toBeUndefined()
    expect(buildQuoteMismatchNotice(data!, [makeQuote()], 'ht')).toContain(formatEuro(2250.6))
    // La référence reste visible dans le récapitulatif du chat
    expect(formatAppliedData(data!)).toContain('Devis cité : DEV-2026-035')
  })

  it('référence vide ou nulle (OpenAI renvoie null) → absente', () => {
    const base = { clientName: 'VILLE DE METZ', items: [] }
    expect(validateParsedData({ ...base, quoteReference: null }, 'ht')?.quoteReference).toBeUndefined()
    expect(validateParsedData({ ...base, quoteReference: '  ' }, 'ht')?.quoteReference).toBeUndefined()
  })
})
