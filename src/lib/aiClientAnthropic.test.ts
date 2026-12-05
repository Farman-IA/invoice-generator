import { describe, it, expect, vi, beforeEach } from 'vitest'

// Claude SIMULÉ : aucun appel réseau, aucun jeton facturé. On remplace le SDK
// officiel par un faux qui enregistre ce qu'on lui envoie et renvoie une
// réponse préparée par chaque test.
const sdk = vi.hoisted(() => ({
  create: vi.fn(),
  list: vi.fn(),
  options: [] as Record<string, unknown>[],
}))
vi.mock('@anthropic-ai/sdk', () => ({
  default: class {
    messages = { create: sdk.create }
    models = { list: sdk.list }
    constructor(opts: Record<string, unknown>) { sdk.options.push(opts) }
  },
}))
// Lecture de fichier simulée (FileReader n'existe pas hors navigateur)
vi.mock('./fileToAIInput', () => ({
  fileToBase64: async () => 'QUJD',
  isPdf: (f: File) => f.type === 'application/pdf',
  isImage: (f: File) => f.type.startsWith('image/'),
}))
// Réduction de photo simulée (pas de canvas hors navigateur) : renvoie l'image telle quelle
vi.mock('./imageForClaude', async importOriginal => ({
  ...(await importOriginal<typeof import('./imageForClaude')>()),
  shrinkImageForClaude: async (f: File) => f,
}))

import { callAnthropic, callAnthropicWithFile, readClaudeResponse, ClaudeStopError } from './aiClientAnthropic'
import { finalizeAIResponse, toAIErrorResult } from './aiResult'
import { toClaudeMessages } from './aiClientAnthropic'
import { validateApiKey } from './aiKeyValidation'

// Réponse Claude type : un bloc de réflexion interne puis le JSON
const reply = (json: object, stop_reason = 'end_turn') => ({
  stop_reason,
  content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(json) }],
})

beforeEach(() => {
  sdk.create.mockReset()
  sdk.list.mockReset()
  sdk.options.length = 0
})

describe('Claude — chemin texte (chat multi-tours)', () => {
  it('envoie une requête conforme et le TTC énoncé reste sacré', async () => {
    sdk.create.mockResolvedValue(reply({
      message: '',
      clientName: 'CAP COMPETENCES',
      items: [{ description: 'Repas', quantity: 53, amount: 1590, amountKind: 'total_ttc', vatRate: 10 }],
    }))
    const history = [
      { role: 'assistant' as const, content: 'Bonjour !' }, // tour d'accueil en tête : écarté
      { role: 'user' as const, content: '53 repas' },
      { role: 'assistant' as const, content: '' }, // tour vide : écarté
      { role: 'assistant' as const, content: 'Quel prix ?' },
    ]
    const raw = await callAnthropic('sk-ant-test', 'claude-haiku-5-5', 'PROMPT', history, '1590 € TTC', 'ttc')

    const req = sdk.create.mock.calls[0][0]
    expect(req.model).toBe('claude-haiku-5-5')
    expect(req.system).toBe('PROMPT')
    expect(req.output_config.format.type).toBe('json_schema')
    expect(req.output_config.effort).toBe('low')
    // Interdits sur ces modèles (erreur 400) : jamais envoyés
    expect(req).not.toHaveProperty('temperature')
    expect(req.messages.at(-1)).toEqual({ role: 'user', content: '1590 € TTC' })
    expect(req.messages.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant', 'user'])
    expect(sdk.options[0]).toMatchObject({ dangerouslyAllowBrowser: true, maxRetries: 0 })
    // Délai transmis au SDK : la requête est vraiment coupée au bout de 60 s
    expect(sdk.create.mock.calls[0][1]).toEqual({ timeout: 60000 })

    const result = finalizeAIResponse(raw, 'ttc')
    const line = result.data!.items[0]
    expect(line.unitPriceTTC! * line.quantity).toBeCloseTo(1590, 2)
  })
  it('deux messages utilisateur de suite (après une erreur) : transmis tels quels', () => {
    const messages = toClaudeMessages([{ role: 'user', content: 'a' }], 'b')
    expect(messages).toEqual([{ role: 'user', content: 'a' }, { role: 'user', content: 'b' }])
  })
})

describe('Claude — chemin fichier', () => {
  it('PDF : envoyé en document natif, avant la consigne', async () => {
    sdk.create.mockResolvedValue(reply({ message: 'ok' }))
    const pdf = new File(['%PDF'], 'bc.pdf', { type: 'application/pdf' })
    await callAnthropicWithFile('sk-ant-test', 'claude-sonnet-5-5', 'PROMPT', pdf, 'Extrais', 'ht')
    const content = sdk.create.mock.calls[0][0].messages[0].content
    expect(content[0]).toEqual({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'QUJD' } })
    expect(content[1]).toEqual({ type: 'text', text: 'Extrais' })
  })

  it('image PNG : envoyée en bloc image', async () => {
    sdk.create.mockResolvedValue(reply({ message: 'ok' }))
    const png = new File(['x'], 'photo.png', { type: 'image/png' })
    await callAnthropicWithFile('sk-ant-test', 'claude-haiku-5-5', 'PROMPT', png, 'Extrais', 'ht')
    expect(sdk.create.mock.calls[0][0].messages[0].content[0].source.media_type).toBe('image/png')
  })

  it('photo encore trop lourde après réduction : message clair, aucun appel payant', async () => {
    const big = new File([new Uint8Array(3_600_000)], 'photo.jpg', { type: 'image/jpeg' })
    const err = await callAnthropicWithFile('k', 'claude-haiku-5-5', 'P', big, 'x', 'ht').catch(e => e)
    expect(err).toBeInstanceOf(ClaudeStopError)
    expect(err.message).toMatch(/Image trop lourde/)
    expect(sdk.create).not.toHaveBeenCalled()
  })
})

describe('Claude — réponses inutilisables', () => {
  it('refus : message clair, sans bouton Réessayer', async () => {
    sdk.create.mockResolvedValue({ stop_reason: 'refusal', content: [] })
    const err = await callAnthropic('k', 'claude-haiku-5-5', 'P', [], 'x', 'ht').catch(e => e)
    expect(err).toBeInstanceOf(ClaudeStopError)
    const result = toAIErrorResult(err, 'anthropic')
    expect(result.error).toMatch(/Claude a refusé/)
    expect(result.isRetryable).toBe(false)
  })

  it('réponse coupée (max_tokens) : message clair', () => {
    expect(() => readClaudeResponse({ stop_reason: 'max_tokens', content: [] }))
      .toThrow(/coupée avant la fin/)
  })

  it('coupure internet (« Connection error. ») : message réseau, réessayable', () => {
    const result = toAIErrorResult(new Error('Connection error.'), 'anthropic')
    expect(result.error).toMatch(/Erreur réseau/)
    expect(result.isRetryable).toBe(true)
  })

  it('crédits épuisés : renvoie vers la console Anthropic', () => {
    const result = toAIErrorResult(new Error('400 Your credit balance is too low'), 'anthropic')
    expect(result.error).toMatch(/console\.anthropic\.com/)
  })
})

describe('Claude — validation de la clé', () => {
  it('utilise la liste des modèles (gratuite), jamais un message payant', async () => {
    sdk.list.mockResolvedValue({ data: [] })
    const result = await validateApiKey('sk-ant-test', 'anthropic')
    expect(result.isValid).toBe(true)
    expect(sdk.list).toHaveBeenCalled()
    expect(sdk.create).not.toHaveBeenCalled()
  })

  it('clé refusée (401) : invalide', async () => {
    sdk.list.mockRejectedValue(new Error('401 invalid x-api-key'))
    const result = await validateApiKey('sk-ant-faux', 'anthropic')
    expect(result).toEqual({ isValid: false, error: 'Clé API invalide.' })
  })
})
