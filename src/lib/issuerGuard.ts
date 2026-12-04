// Garde-fou : l'IA ne doit jamais donner au client les coordonnées de NOTRE
// entreprise (le fournisseur qui émet la facture).
//
// Cas réel (04/12/2026, bon de commande 26BG90003 de la Ville de Metz) : le bon
// de commande affiche aussi le bloc du fournisseur (« 3 RUE FELIX SAVART »,
// SIRET 49301967300018 dans « Vos références »). Si l'IA les relève comme
// données du client, elles écrasent celles de la mairie au carnet, et la
// facture part sur Chorus Pro avec notre SIRET à la place du sien.
// Ce n'est jamais fait en silence : le chat dit ce qui a été écarté.

import type { IssuerProfile, ParsedInvoiceData } from '@/types/invoice'

// Résultat : la proposition nettoyée + le texte d'explication (null si rien écarté)
export interface IssuerGuardResult {
  data: ParsedInvoiceData
  notice: string | null
}

// Ne garde que lettres et chiffres, sans accents ni majuscules :
// « 3 RUE FELIX SAVART » et « 3 Rue Félix Savart » deviennent identiques.
function normalize(text?: string): string {
  return (text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/gi, '')
    .toLowerCase()
}

// Ne garde que les chiffres (« 493 019 673 00018 » → « 49301967300018 »)
function digits(text?: string): string {
  return (text ?? '').replace(/\D/g, '')
}

// Retire de la proposition de l'IA les champs client qui sont en réalité les
// nôtres. Les champs sont retirés (et non vidés) : pour un client du carnet,
// ses vraies coordonnées sont alors reprises du carnet à l'application.
export function removeIssuerFromClient(
  data: ParsedInvoiceData,
  issuer: IssuerProfile | null,
): IssuerGuardResult {
  const unchanged = { data, notice: null }
  if (!issuer) return unchanged

  // Nos identifiants : SIRET (14 chiffres), SIREN (9 premiers chiffres du
  // SIRET s'il n'est pas saisi) et n° de TVA (« FR » + clé + SIREN).
  const ourSiret = digits(issuer.siret)
  const ourSiren = digits(issuer.siren) || ourSiret.slice(0, 9)
  const ourTva = normalize(issuer.tvaNumber)
  const ourAddress = normalize(issuer.address)

  const isOurSiret = ourSiret.length === 14 && digits(data.clientSiret) === ourSiret
  const isOurSiren = ourSiren.length === 9 && digits(data.clientSiren) === ourSiren
  const clientTva = normalize(data.clientTvaNumber)
  const isOurTva = clientTva !== '' && (
    clientTva === ourTva || (ourSiren.length === 9 && digits(clientTva).slice(-9) === ourSiren)
  )
  // Adresse : même numéro et même rue que la nôtre (la ville peut suivre).
  // 6 caractères minimum : une adresse émetteur tronquée (« 3 ») ne doit pas
  // faire écarter toutes les adresses qui commencent par 3.
  const isOurAddress = ourAddress.length >= 6 && normalize(data.clientAddress).startsWith(ourAddress)

  // removed = une ligne d'explication par information écartée
  const removed: string[] = []
  const cleaned: ParsedInvoiceData = { ...data }
  if (isOurSiret) { removed.push(`SIRET ${data.clientSiret}`); delete cleaned.clientSiret }
  if (isOurSiren) { removed.push(`SIREN ${data.clientSiren}`); delete cleaned.clientSiren }
  if (isOurTva) { removed.push(`TVA ${data.clientTvaNumber}`); delete cleaned.clientTvaNumber }
  if (isOurAddress) {
    const place = [data.clientAddress, data.clientPostalCode, data.clientCity].filter(Boolean).join(' ')
    removed.push(`adresse ${place}`)
    // Tout le bloc adresse vient du même endroit : on le retire en entier
    delete cleaned.clientAddress
    delete cleaned.clientAddressLine2
    delete cleaned.clientPostalCode
    delete cleaned.clientCity
  }
  if (removed.length === 0) return unchanged

  return {
    data: cleaned,
    notice: `🛡️ Écarté du client, car ce sont les coordonnées de votre entreprise (le fournisseur) : ${removed.join(' ; ')}. Pour un client du carnet, ses propres coordonnées seront reprises du carnet. Vérifiez-les avant d'appliquer.`,
  }
}
