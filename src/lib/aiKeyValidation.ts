import { GoogleGenAI } from '@google/genai'
import OpenAI from 'openai'
import Anthropic from '@anthropic-ai/sdk'
import { providerFromModel } from './aiProviders'
import type { AIProvider, AIModel } from '@/types/invoice'

// Ré-export : la détection par préfixe vit désormais dans le catalogue des fournisseurs
export { inferProviderFromKey } from './aiProviders'

export interface ApiKeyValidationResult {
  isValid: boolean
  error: string | null
}

export async function validateApiKey(
  apiKey: string,
  providerOrModel: AIProvider | AIModel = 'google',
): Promise<ApiKeyValidationResult> {
  if (!apiKey.trim()) return { isValid: false, error: 'Clé API vide.' }

  // Compatibilité ascendante : si on reçoit un nom de modèle, on déduit le provider.
  let provider: AIProvider
  if (providerOrModel === 'google' || providerOrModel === 'openai' || providerOrModel === 'anthropic') {
    provider = providerOrModel
  } else {
    provider = providerFromModel(providerOrModel)
  }

  try {
    if (provider === 'anthropic') {
      // Claude : on demande la liste des modèles, appel GRATUIT (aucun jeton
      // facturé) qui échoue en 401 si la clé est fausse ou révoquée.
      const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 0 })
      await client.models.list({ limit: 1 })
    } else if (provider === 'openai') {
      const openai = new OpenAI({ apiKey, dangerouslyAllowBrowser: true })
      await openai.chat.completions.create({
        model: 'gpt-4o-mini',
        messages: [{ role: 'user', content: 'Réponds juste "ok".' }],
        max_tokens: 5,
      })
    } else {
      const ai = new GoogleGenAI({ apiKey })
      await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: 'Réponds juste "ok".',
        config: { maxOutputTokens: 5 },
      })
    }
    return { isValid: true, error: null }
  } catch (err) {
    if (!(err instanceof Error)) return { isValid: false, error: 'Erreur inconnue.' }
    const msg = err.message.toLowerCase()
    if (msg.includes('api key') || msg.includes('401') || msg.includes('unauthorized') || msg.includes('invalid_api_key'))
      return { isValid: false, error: 'Clé API invalide.' }
    if (msg.includes('429') || msg.includes('rate') || msg.includes('quota'))
      return { isValid: true, error: null } // quota = clé valide mais limitée
    if (msg.includes('network') || msg.includes('fetch') || msg.includes('failed'))
      return { isValid: false, error: 'Erreur réseau. Vérifiez votre connexion.' }
    return { isValid: false, error: `Erreur : ${err.message.substring(0, 80)}` }
  }
}
