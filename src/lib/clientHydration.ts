// Complétion automatique ("hydratation") d'un client à partir du carnet,
// juste avant d'enregistrer ou de finaliser une facture/un devis.
// Extrait de App.tsx pour être testable.

import type { ClientInfo, ClientRecord } from '@/types/invoice'

// Champs "personnes" : ils changent d'une mission à l'autre chez certains
// clients (ex : Cap Compétences, un contact différent par session). On ne les
// complète JAMAIS en silence, car l'utilisateur ne voit pas l'ajout avant que
// la facture soit figée. Incident FAC-2026-259 (06/11/2026) : le Service vide
// a été rempli en silence avec un ancien nom de contact resté au carnet.
// Ces champs restent remplis quand on CHOISIT le client dans la liste
// déroulante (action visible à l'écran).
export const PEOPLE_FIELDS: ReadonlyArray<keyof ClientInfo> = ['contactName', 'department']

// Calcule les champs à compléter : seulement ceux VIDES sur la facture
// (current = client en cours) et REMPLIS au carnet (match = fiche trouvée),
// hors champs "personnes". Renvoie null s'il n'y a rien à compléter.
export function computeClientHydration(
  current: ClientInfo,
  match: ClientRecord | null,
): Partial<ClientInfo> | null {
  if (!match) return null
  const patch: Partial<ClientInfo> = {}
  for (const [key, value] of Object.entries(match)) {
    if (key === 'id') continue
    const k = key as keyof ClientInfo
    if (PEOPLE_FIELDS.includes(k)) continue
    if (typeof value !== 'string' || value.trim() === '') continue
    const currentValue = current[k]
    if (typeof currentValue === 'string' && currentValue.trim() === '') {
      ;(patch as Record<string, string>)[k] = value
    }
  }
  return Object.keys(patch).length > 0 ? patch : null
}
