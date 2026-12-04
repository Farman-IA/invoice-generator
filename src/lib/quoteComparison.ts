// Compare la proposition de l'IA avec le devis que le document cite
// (ex: bon de commande de la Ville de Metz « Référence DEVIS DEV-2026-035 »).
//
// Décision de Farman (04/12/2026) : la facture suit les prix du bon de
// commande, car c'est le montant engagé par le client. Ce module ne MODIFIE
// donc rien : il PRÉVIENT seulement quand le total diffère de celui du devis
// (ex: 27,28 € HT arrondis par la mairie → 2 250,60 € au lieu de 2 250,00 €),
// pour que l'utilisateur comprenne l'écart et choisisse avant d'appliquer.

import { buildItemsFromAI } from '@/lib/applyAIData'
import { calculateTotals, formatEuro } from '@/lib/calculations'
import { getEffectiveUnitPriceHT, toCents } from '@/lib/money'
import type { LineItem, ParsedInvoiceData, PriceMode, SavedQuote } from '@/types/invoice'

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
function findRoundedQuoteLine(
  item: ParsedInvoiceData['items'][number],
  quoteItems: LineItem[],
): LineItem | null {
  if (item.unitPriceTTC != null) return null
  return quoteItems.find(q =>
    q.vatRate === item.vatRate
    && q.unitPriceTTC != null && q.unitPriceTTC > 0
    && Math.abs(toCents(getEffectiveUnitPriceHT(q.unitPrice, q.unitPriceTTC, q.vatRate)) - toCents(item.unitPrice)) <= 1,
  ) ?? null
}

// Construit l'alerte à afficher dans le chat, ou null s'il n'y a rien à
// signaler (pas de devis cité, devis absent de l'appli, totaux identiques).
// priceMode (mode de prix HT/TTC de l'émetteur) : le total est calculé
// exactement comme il le sera sur la facture.
export function buildQuoteMismatchNotice(
  data: ParsedInvoiceData,
  quotes: SavedQuote[],
  priceMode: PriceMode,
): string | null {
  if (!data.quoteReference || !data.items?.length) return null
  const quote = findQuoteByReference(data.quoteReference, quotes)
  if (!quote) return null

  // proposalTTC = total TTC de la proposition ; quoteTTC = total TTC du devis
  // (remise comprise, calculé comme dans le tableau de bord).
  const proposalTTC = calculateTotals(buildItemsFromAI(data, priceMode)).totalTTC
  const quoteTTC = calculateTotals(quote.quote.items, {
    discount: quote.quote.discount,
    discountType: quote.quote.discountType,
  }).totalTTC
  if (toCents(proposalTTC) === toCents(quoteTTC)) return null

  const lines = [
    `⚠️ Ce document cite le devis ${quote.quote.number}, mais le total n'est pas le même :`,
    `• Avec les prix du document : ${formatEuro(proposalTTC)} € TTC (c'est ce qui sera appliqué)`,
    `• Devis ${quote.quote.number} : ${formatEuro(quoteTTC)} € TTC`,
  ]

  // Détail des lignes dont le prix a été arrondi par le client
  const roundedPrices: number[] = []
  for (const item of data.items) {
    const quoteLine = findRoundedQuoteLine(item, quote.quote.items)
    if (!quoteLine || quoteLine.unitPriceTTC == null) continue
    roundedPrices.push(quoteLine.unitPriceTTC)
    let detail = `Prix « ${item.description} » : ${formatEuro(item.unitPrice)} € HT ici, ${formatEuro(quoteLine.unitPriceTTC)} € TTC sur le devis`
    if (quoteLine.quantity !== item.quantity) detail += ` ; quantité : ${item.quantity} ici, ${quoteLine.quantity} sur le devis`
    lines.push(`${detail}.`)
  }

  // Comment suivre le devis si l'utilisateur le préfère : une phrase que
  // l'IA sait traiter (prix TTC énoncé = TTC conservé au centime).
  if (roundedPrices.length === 1) {
    lines.push(`Pour suivre le devis, répondez par exemple « prends ${formatEuro(roundedPrices[0])} € TTC comme sur le devis ».`)
  } else if (roundedPrices.length > 1) {
    lines.push('Pour suivre le devis, répondez par exemple « prends les prix TTC du devis ».')
  }
  return lines.join('\n')
}
