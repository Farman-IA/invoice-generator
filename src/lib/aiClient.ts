import { GoogleGenAI } from '@google/genai'
import OpenAI from 'openai'
import { toast } from 'sonner'
import { buildInvoiceSchema, buildOpenAIInvoiceSchema } from './aiSchemas'
import { providerFromModel } from './aiProviders'
import type { AIModel, AIProvider, AISettings, PriceMode } from '@/types/invoice'

export function getProvider(settings: Pick<AISettings, 'provider' | 'model'>): AIProvider {
  return settings.provider ?? providerFromModel(settings.model)
}

// Nom lisible du modèle, affiché en badge dans l'en-tête du chat pour que
// l'utilisateur VOIE quel cerveau répond (et détecte un mauvais réglage
// du genre "je croyais être sur ChatGPT mais c'est Gemini qui tourne").
const MODEL_LABELS: Record<AIModel, string> = {
  'gemini-2.5-flash': 'Gemini 2.5 Flash',
  'gemini-2.5-pro': 'Gemini 2.5 Pro',
  'gpt-4o-mini': 'GPT-4o mini',
  'gpt-4o': 'GPT-4o',
  'gpt-5.4-mini': 'GPT-5.4 mini',
  'gpt-5.4': 'GPT-5.4',
  'claude-haiku-5-5': 'Claude Haiku 5.5',
  'claude-sonnet-5-5': 'Claude Sonnet 5.5',
}

export function modelLabel(model: AIModel): string {
  return MODEL_LABELS[model] ?? model
}

// Retry automatique sur 503 (serveurs surchargés) :
// jusqu'à 2 nouvelles tentatives (attente 2s puis 4s). Le timeout
// (30s par défaut) s'applique PAR tentative, pas au total.
// timeoutMs = délai d'attente maximal d'une tentative, en millisecondes.
export async function callWithRetry<T>(
  fn: () => Promise<T>,
  providerLabel: string,
  maxRetries = 2,
  timeoutMs = 30000,
): Promise<T> {
  let attempt = 0
  while (true) {
    try {
      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`Timeout : l'IA n'a pas répondu en ${timeoutMs / 1000} secondes`)), timeoutMs)
      )
      return await Promise.race([fn(), timeoutPromise])
    } catch (err) {
      const isOverload = err instanceof Error && /503|unavailable|overloaded/i.test(err.message)
      if (!isOverload || attempt >= maxRetries) throw err
      attempt++
      const delayMs = 2000 * Math.pow(2, attempt - 1) // 2000ms puis 4000ms
      toast.info(`${providerLabel} surchargé — nouvelle tentative dans ${Math.round(delayMs / 1000)}s…`)
      await new Promise(resolve => setTimeout(resolve, delayMs))
    }
  }
}

// Un tour de la conversation du chat (question de l'utilisateur ou réponse
// de l'assistant). Transmis aux IA comme de VRAIS messages séparés — pas
// collé en bloc dans le prompt système — pour qu'elles suivent le fil et
// fusionnent les infos données en plusieurs fois (quantités au message 1,
// prix au message 2...).
export interface ChatTurn {
  role: 'user' | 'assistant'
  content: string
}

export async function callGemini(apiKey: string, model: AIModel, systemPrompt: string, history: ChatTurn[], userText: string, priceMode: PriceMode): Promise<string> {
  const ai = new GoogleGenAI({ apiKey })
  // Gemini nomme le rôle assistant "model" — même structure que le parsing
  // de fichiers (useAIFileParser) qui utilise déjà systemInstruction.
  const contents = [
    ...history.map(turn => ({
      role: turn.role === 'assistant' ? ('model' as const) : ('user' as const),
      parts: [{ text: turn.content }],
    })),
    { role: 'user' as const, parts: [{ text: userText }] },
  ]
  const response = await callWithRetry(
    () => ai.models.generateContent({
      model,
      contents,
      config: {
        systemInstruction: systemPrompt,
        responseMimeType: 'application/json',
        responseSchema: buildInvoiceSchema(priceMode),
      },
    }),
    'Gemini',
  )
  return response.text ?? '{}'
}

export async function callOpenAI(apiKey: string, model: AIModel, systemPrompt: string, history: ChatTurn[], userText: string, priceMode: PriceMode): Promise<string> {
  const openai = new OpenAI({ apiKey, dangerouslyAllowBrowser: true })
  const response = await callWithRetry(
    () => openai.chat.completions.create({
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        ...history.map(turn => ({ role: turn.role, content: turn.content })),
        { role: 'user', content: userText },
      ],
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: 'invoice_data',
          strict: true,
          schema: buildOpenAIInvoiceSchema(priceMode),
        },
      },
    }),
    'OpenAI',
  )
  return response.choices[0]?.message?.content ?? '{}'
}

export function formatError(err: unknown, provider: AIProvider): string {
  if (!(err instanceof Error)) return 'Erreur inattendue. Réessayez.'
  const msg = err.message.toLowerCase()
  const isGoogle = provider === 'google'
  const isClaude = provider === 'anthropic'
  const providerName = isGoogle ? 'Gemini' : isClaude ? 'Claude' : 'OpenAI'
  // Claude : crédits épuisés ou plafond de dépense de l'espace atteint (erreur 400)
  if (isClaude && (msg.includes('credit balance') || msg.includes('usage limit')))
    return 'Crédits Claude épuisés ou plafond de dépense atteint. Vérifiez sur console.anthropic.com → Billing / Limits.'
  if (msg.includes('api key') || msg.includes('401') || msg.includes('unauthorized'))
    return 'Clé API invalide. Vérifiez-la dans Réglages → Mon profil.'
  if (msg.includes('429') || msg.includes('rate') || msg.includes('quota')) {
    if (isGoogle)
      return 'Quota API dépassé. La clé gratuite Gemini est limitée à ~15 requêtes/min. Attendez 1-2 minutes avant de réessayer.'
    if (isClaude)
      return 'Limite Claude atteinte (trop de requêtes, ou plafond de dépense de l\'espace atteint). Vérifiez sur console.anthropic.com → Billing / Limits.'
    return 'Quota OpenAI dépassé ou crédits insuffisants. Vérifiez vos crédits sur platform.openai.com/billing.'
  }
  if (msg.includes('503') || msg.includes('unavailable') || msg.includes('overloaded')) {
    if (isGoogle)
      return 'Serveurs Gemini surchargés (503). Réessayez dans 30-60 secondes, ou basculez sur OpenAI dans Réglages.'
    if (isClaude)
      return 'Serveurs Claude surchargés. Réessayez dans 30-60 secondes, ou basculez sur OpenAI dans Réglages.'
    return 'Serveurs OpenAI surchargés (503). Réessayez dans 30-60 secondes, ou basculez sur Gemini dans Réglages.'
  }
  if (msg.includes('500') || msg.includes('internal'))
    return `Erreur côté ${providerName} (500). Réessayez dans quelques instants.`
  // 'connection' : le SDK Claude (et OpenAI) écrit « Connection error. » si internet coupe
  if (msg.includes('network') || msg.includes('fetch') || msg.includes('failed') || msg.includes('connection'))
    return 'Erreur réseau. Vérifiez votre connexion internet.'
  if (msg.includes('404') || msg.includes('model not found') || msg.includes('models/'))
    return 'Modèle IA non disponible. Essayez un autre modèle dans les réglages.'
  return `Erreur lors de l'analyse. Réessayez. (${msg.substring(0, 80)})`
}
