// Client Claude (Anthropic) de l'assistant IA : chat multi-tours ET lecture
// de fichiers. Séparé de aiClient.ts pour garder chaque fichier lisible.
// Mêmes règles que les autres fournisseurs : l'IA ne fait que RECOPIER et
// QUALIFIER les montants (amount/amountKind), le code fait tous les calculs.
import Anthropic from '@anthropic-ai/sdk'
import { callWithRetry, type ChatTurn } from './aiClient'
import { buildAnthropicInvoiceSchema } from './aiSchemas'
import { fileToBase64, isPdf, isImage } from './fileToAIInput'
import { shrinkImageForClaude, CLAUDE_IMAGE_MAX_BYTES } from './imageForClaude'
import type { AIModel, PriceMode } from '@/types/invoice'

// Plafond de jetons de la réponse (réflexion interne comprise). Notre JSON
// en utilise quelques centaines : 16 000 laisse une large marge, et seuls
// les jetons réellement produits sont facturés.
const MAX_TOKENS = 16000
// Claude peut lire un long PDF : on lui laisse 60 s au lieu de 30.
// Passé aussi au SDK, pour que la requête soit vraiment interrompue (et pas
// seulement ignorée) si l'utilisateur renvoie le fichier.
const CLAUDE_TIMEOUT_MS = 60000

// Erreur "propre" : Claude a répondu, mais sans réponse exploitable
// (refus ou réponse coupée). Son message est déjà rédigé pour l'utilisateur.
export class ClaudeStopError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ClaudeStopError'
  }
}

function createClient(apiKey: string) {
  // dangerouslyAllowBrowser : l'appel part du navigateur, comme pour OpenAI —
  // la clé reste dans le navigateur de l'utilisateur, jamais dans le code.
  // maxRetries 0 : les nouvelles tentatives sont gérées par callWithRetry
  // (avec le petit message "surchargé"), pas en double par le SDK.
  return new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 0 })
}

// Lit la réponse de Claude. On regarde POURQUOI il s'est arrêté AVANT de lire
// le texte : un refus ou une réponse coupée ne respecte pas le schéma JSON.
export function readClaudeResponse(response: Pick<Anthropic.Message, 'stop_reason' | 'content'>): string {
  if (response.stop_reason === 'refusal') {
    throw new ClaudeStopError(
      'Claude a refusé de traiter cette demande (filtre de sécurité d\'Anthropic). Reformulez, ou choisissez un autre modèle dans Réglages → Mon profil.',
    )
  }
  if (response.stop_reason === 'max_tokens' || response.stop_reason === 'model_context_window_exceeded') {
    throw new ClaudeStopError(
      'La réponse de Claude a été coupée avant la fin (trop longue). Envoyez le document en plusieurs parties, ou essayez un autre modèle.',
    )
  }
  // Seuls les blocs "text" contiennent le JSON (la réflexion interne est à part)
  const text = response.content
    .map(block => (block.type === 'text' ? block.text : ''))
    .join('')
    .trim()
  return text || '{}'
}

// Paramètres communs aux deux chemins. Volontairement ABSENTS : temperature
// (refusée par ces modèles) et réponse pré-remplie (refusée aussi).
// effort 'low' : c'est de l'extraction, pas un raisonnement — plus rapide et moins cher.
function baseRequest(model: AIModel, systemPrompt: string, priceMode: PriceMode) {
  return {
    model,
    max_tokens: MAX_TOKENS,
    system: systemPrompt,
    output_config: {
      effort: 'low' as const,
      format: { type: 'json_schema' as const, schema: buildAnthropicInvoiceSchema(priceMode) },
    },
  }
}

// Historique du chat → messages Claude. On écarte les tours vides (refusés
// par l'API) et ceux de l'assistant placés en tête : la conversation
// envoyée doit commencer par un message de l'utilisateur.
export function toClaudeMessages(history: ChatTurn[], userText: string): Anthropic.MessageParam[] {
  const turns = history.filter(turn => turn.content.trim() !== '')
  while (turns.length > 0 && turns[0].role === 'assistant') turns.shift()
  return [
    ...turns.map(turn => ({ role: turn.role, content: turn.content })),
    { role: 'user' as const, content: userText },
  ]
}

// Chemin texte : le chat, avec l'historique en vrais tours de conversation
export async function callAnthropic(apiKey: string, model: AIModel, systemPrompt: string, history: ChatTurn[], userText: string, priceMode: PriceMode): Promise<string> {
  const client = createClient(apiKey)
  const response = await callWithRetry(
    () => client.messages.create({
      ...baseRequest(model, systemPrompt, priceMode),
      messages: toClaudeMessages(history, userText),
    }, { timeout: CLAUDE_TIMEOUT_MS }), // coupe vraiment la requête au bout du délai
    'Claude',
    2,
    CLAUDE_TIMEOUT_MS,
  )
  return readClaudeResponse(response)
}

// Chemin fichier. Claude lit le PDF lui-même (texte ET rendu des pages) :
// un seul chemin couvre les PDF texte et les PDF scannés, toutes pages comprises.
// Les images (PNG/JPG) partent telles quelles, réduites seulement si trop lourdes.
export async function callAnthropicWithFile(apiKey: string, model: AIModel, systemPrompt: string, file: File, userPrompt: string, priceMode: PriceMode): Promise<string> {
  let fileBlock: Anthropic.ContentBlockParam
  if (isPdf(file)) {
    const data = await fileToBase64(file) // contenu du fichier en Base64, sans préfixe
    fileBlock = { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } }
  } else if (isImage(file)) {
    const image = await shrinkImageForClaude(file) // photo trop lourde → réduite
    if (image.size > CLAUDE_IMAGE_MAX_BYTES) {
      throw new ClaudeStopError('Image trop lourde pour Claude, même réduite. Envoyez une photo plus petite, ou le PDF du document.')
    }
    const mediaType = image.type === 'image/png' ? 'image/png' : 'image/jpeg'
    fileBlock = { type: 'image', source: { type: 'base64', media_type: mediaType, data: await fileToBase64(image) } }
  } else {
    throw new Error('Format non supporté')
  }

  const client = createClient(apiKey)
  const response = await callWithRetry(
    () => client.messages.create({
      ...baseRequest(model, systemPrompt, priceMode),
      // Le fichier d'abord, la consigne ensuite : ordre conseillé par Anthropic
      messages: [{ role: 'user', content: [fileBlock, { type: 'text', text: userPrompt }] }],
    }, { timeout: CLAUDE_TIMEOUT_MS }), // coupe vraiment la requête au bout du délai
    'Claude',
    2,
    CLAUDE_TIMEOUT_MS,
  )
  return readClaudeResponse(response)
}
