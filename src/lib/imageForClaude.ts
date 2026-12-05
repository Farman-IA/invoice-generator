// Prépare une photo pour Claude. Anthropic refuse toute image de plus de 5 Mo
// une fois encodée en Base64 (le Base64 grossit le fichier d'un tiers), alors
// que l'appli accepte jusqu'à 10 Mo. Une photo trop lourde est donc réduite
// dans le navigateur avant l'envoi. Les autres fournisseurs ne sont pas concernés.

// 3,5 Mo bruts ≈ 4,7 Mo en Base64 : juste sous la limite de 5 Mo
export const CLAUDE_IMAGE_MAX_BYTES = 3_500_000
// Au-delà de 2 576 px sur le grand côté, Claude réduit l'image lui-même :
// envoyer plus grand n'apporte aucun détail, seulement du poids.
const CLAUDE_IMAGE_MAX_EDGE = 2576

// Nouvelles dimensions qui tiennent dans maxEdge, proportions gardées
// (une image déjà assez petite n'est jamais agrandie)
export function fitWithin(width: number, height: number, maxEdge: number) {
  const scale = Math.min(1, maxEdge / Math.max(width, height))
  return { width: Math.round(width * scale), height: Math.round(height * scale) }
}

// Renvoie l'image telle quelle si elle passe, sinon une copie JPEG réduite.
// Le résultat peut rester trop lourd (image énorme et très détaillée) :
// l'appelant le vérifie et affiche un message clair.
export async function shrinkImageForClaude(file: File): Promise<File> {
  if (file.size <= CLAUDE_IMAGE_MAX_BYTES) return file

  const bitmap = await createImageBitmap(file)
  const { width, height } = fitWithin(bitmap.width, bitmap.height, CLAUDE_IMAGE_MAX_EDGE)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Impossible de préparer l\'image')
  // Fond blanc : un PNG transparent deviendrait noir en JPEG
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, width, height)
  ctx.drawImage(bitmap, 0, 0, width, height)
  bitmap.close()

  // Qualité 0,85 : texte d'un bon de commande toujours net, poids divisé
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.85))
  if (!blob) throw new Error('Impossible de préparer l\'image')
  return new File([blob], file.name.replace(/\.\w+$/, '.jpg'), { type: 'image/jpeg' })
}
