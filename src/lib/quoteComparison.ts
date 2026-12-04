// Compare la proposition de l'IA avec le devis que le document cite
// (ex: bon de commande de la Ville de Metz « Référence DEVIS DEV-2026-035 »).
//
// Décision de Farman (04/12/2026, Ville de Metz) : « ça doit faire 75 × 30 =
// 2 250, c'est ce que Pokky a facturé ». Quand le client a seulement converti
// notre prix TTC en HT et l'a arrondi (30 € TTC → 27,28 € HT), la facture
// reprend le prix TTC du devis : 2 250,00 € et non 2 250,60 €. Ce n'est
// jamais fait en silence : le chat explique le changement avant « Appliquer ».
// Tout autre écart (quantité, vrai changement de prix) garde les chiffres du
// document et affiche seulement une alerte.

import { buildItemsFromAI } from '@/lib/applyAIData'
import { calculateTotals, formatEuro } from '@/lib/calculations'
import { getEffectiveUnitPriceHT, toCents } from '@/lib/money'
import type { LineItem, ParsedInvoiceData, PriceMode, SavedQuote } from '@/types/invoice'

type ParsedItem = ParsedInvoiceData['items'][number]

// Résultat : la proposition à montrer dans l'aperçu + le texte d'explication
export interface QuoteReconciliation {
  data: ParsedInvoiceData
  notice: string | null
}

// Ramène une référence à ses seules lettres et chiffres, en majuscules :
// « dev 2026-035 » et « DEV-2026-035 » désignent le même devis.
function normalizeReference(reference: string): string {
  return reference.replace(/[^a-z0-9]/gi, '').toUpperCase()
}

// Retrouve le devis cité parmi les devis enregistrés (null s'il n'y est pas).
export function findQuoteByReference(reference: string, quotes: SavedQuote[]): SavedQuote | null {
  const wanted = normalizeReference(reference)
  if (wanted === '') return null
  return quotes.find(q => normalizeReference(q.quote?.number ?? '') === wanted) ?? null
}

// Ligne du devis dont le prix TTC, ramené en HT, tombe à 1 centime près sur
// le prix HT du document : c'est le cas « le client a converti notre prix TTC
// en HT et l'a arrondi ». Seules les lignes du document saisies en HT sont
// concernées (une ligne en TTC garde déjà le TTC exact).
function findRoundedQuoteLine(item: ParsedItem, quoteItems: LineItem[]): LineItem | null {
  if (item.unitPriceTTC != null) return null
  return quoteItems.find(q =>
    q.vatRate === item.vatRate
    && q.unitPriceTTC != null && q.unitPriceTTC > 0
    && Math.abs(toCents(getEffectiveUnitPriceHT(q.unitPrice, q.unitPriceTTC, q.vatRate)) - toCents(item.unitPrice)) <= 1,
  ) ?? null
}

// Total TTC calculé exactement comme il le sera sur la facture
function proposalTotalTTC(data: ParsedInvoiceData, priceMode: PriceMode): number {
  return calculateTotals(buildItemsFromAI(data, priceMode)).totalTTC
}

// Rapproche la proposition de l'IA du devis cité. Renvoie la proposition
// inchangée et aucun texte s'il n'y a rien à signaler (pas de devis cité,
// devis absent de l'appli, totaux identiques).
export function reconcileWithQuote(
  data: ParsedInvoiceData,
  quotes: SavedQuote[],
  priceMode: PriceMode,
): QuoteReconciliation {
  const unchanged = { data, notice: null }
  if (!data.quoteReference || !data.items?.length) return unchanged
  const quote = findQuoteByReference(data.quoteReference, quotes)
  if (!quote) return unchanged
  const number = quote.quote.number

  // 1) Reprendre le prix TTC du devis sur les lignes arrondies par le client.
  //    Le HT est recalculé depuis ce TTC (invariant : HT = round2(TTC / (1 + TVA))).
  //    details = une phrase d'explication par ligne dont le prix est repris.
  const details: string[] = []
  const items = data.items.map(item => {
    const quoteLine = findRoundedQuoteLine(item, quote.quote.items)
    if (!quoteLine?.unitPriceTTC) return item
    const ttc = quoteLine.unitPriceTTC
    let detail = `• « ${item.description} » : ${formatEuro(ttc)} € TTC comme sur le devis (le document indique ${formatEuro(item.unitPrice)} € HT, c'est le même prix converti et arrondi)`
    if (quoteLine.quantity !== item.quantity) detail += ` ; quantité : ${item.quantity} ici, ${quoteLine.quantity} sur le devis`
    details.push(`${detail}.`)
    return { ...item, unitPriceTTC: ttc, unitPrice: getEffectiveUnitPriceHT(0, ttc, item.vatRate) }
  })
  const proposal = details.length > 0 ? { ...data, items } : data

  // 2) Comparer les totaux. documentTTC = total avec les prix du document ;
  //    proposalTTC = total de la proposition ; quoteTTC = total du devis
  //    (remise comprise, calculé comme dans le tableau de bord) ;
  //    sameAsQuote = la proposition tombe au centime sur le total du devis.
  const documentTTC = proposalTotalTTC(data, priceMode)
  const proposalTTC = details.length > 0 ? proposalTotalTTC(proposal, priceMode) : documentTTC
  const quoteTTC = calculateTotals(quote.quote.items, {
    discount: quote.quote.discount,
    discountType: quote.quote.discountType,
  }).totalTTC
  const sameAsQuote = toCents(proposalTTC) === toCents(quoteTTC)
  if (details.length === 0 && sameAsQuote) return unchanged

  const lines: string[] = []
  if (details.length > 0) {
    lines.push(`💡 Prix repris du devis ${number} :`, ...details)
    lines.push(`Total : ${formatEuro(proposalTTC)} € TTC${sameAsQuote ? ', comme le devis' : ''} (avec les prix du document, on serait à ${formatEuro(documentTTC)} €).`)
  }
  if (!sameAsQuote) {
    lines.push(
      details.length > 0
        ? `⚠️ Le total reste différent du devis ${number} (${formatEuro(quoteTTC)} € TTC) : vérifiez avant d'appliquer.`
        : `⚠️ Ce document cite le devis ${number}, mais le total n'est pas le même :\n• Avec les prix du document : ${formatEuro(proposalTTC)} € TTC (c'est ce qui sera appliqué)\n• Devis ${number} : ${formatEuro(quoteTTC)} € TTC`,
    )
  }
  return { data: proposal, notice: lines.join('\n') }
}
