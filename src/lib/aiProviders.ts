// Catalogue des fournisseurs d'IA et de leurs modèles — source unique.
// Avant, ces listes étaient recopiées dans les réglages, le formulaire de clé
// du chat et le client IA : ajouter un fournisseur obligeait à modifier 4 endroits.
import type { AIModel, AIProvider } from '@/types/invoice'

// provider = fournisseur ; keyHint = début typique de la clé ; keyUrl = page où la créer
export const PROVIDERS: { value: AIProvider; label: string; keyHint: string; keyUrl: string }[] = [
  { value: 'google', label: 'Google Gemini', keyHint: 'AIza...', keyUrl: 'https://aistudio.google.com/apikey' },
  { value: 'openai', label: 'OpenAI (ChatGPT)', keyHint: 'sk-...', keyUrl: 'https://platform.openai.com/api-keys' },
  { value: 'anthropic', label: 'Anthropic (Claude)', keyHint: 'sk-ant-...', keyUrl: 'https://console.anthropic.com/settings/keys' },
]

export const MODELS_BY_PROVIDER: Record<AIProvider, { value: AIModel; label: string }[]> = {
  google: [
    { value: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash (rapide, économique)' },
    { value: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro (plus précis)' },
  ],
  openai: [
    { value: 'gpt-5.4-mini', label: 'GPT-5.4 mini (rapide, fiable — recommandé)' },
    { value: 'gpt-5.4', label: 'GPT-5.4 (le plus précis, plus cher)' },
    { value: 'gpt-4o-mini', label: 'GPT-4o mini (ancienne génération, économique)' },
    { value: 'gpt-4o', label: 'GPT-4o (ancienne génération)' },
  ],
  anthropic: [
    { value: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (rapide, très économique)' },
    { value: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (plus précis, plus cher)' },
  ],
}

// Modèle choisi d'office quand on passe sur un fournisseur
export const DEFAULT_MODEL: Record<AIProvider, AIModel> = {
  google: 'gemini-2.5-flash',
  openai: 'gpt-5.4-mini',
  anthropic: 'claude-haiku-5-5',
}

// Devine le fournisseur à partir du nom du modèle — pour les vieux réglages
// enregistrés avant que le champ "provider" existe.
export function providerFromModel(model: string | undefined): AIProvider {
  if (model?.startsWith('gpt')) return 'openai'
  if (model?.startsWith('claude')) return 'anthropic'
  return 'google'
}

// Devine le fournisseur à partir du début de la clé collée.
// "sk-ant-" doit être testé AVANT "sk-" : une clé Claude commence aussi par "sk-".
export function inferProviderFromKey(apiKey: string): AIProvider {
  const trimmed = apiKey.trim()
  if (trimmed.startsWith('sk-ant-')) return 'anthropic'
  if (trimmed.startsWith('sk-')) return 'openai'
  return 'google'
}
