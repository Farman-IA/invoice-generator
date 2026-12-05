import { describe, it, expect } from 'vitest'
import { inferProviderFromKey, providerFromModel, DEFAULT_MODEL, MODELS_BY_PROVIDER } from './aiProviders'
import { getProvider, modelLabel } from './aiClient'
import { buildAnthropicInvoiceSchema, AMOUNT_KINDS } from './aiSchemas'

describe('Reconnaissance du fournisseur', () => {
  it('une clé sk-ant- est une clé Claude, pas OpenAI', () => {
    expect(inferProviderFromKey('  sk-ant-api03-xxx ')).toBe('anthropic')
    expect(inferProviderFromKey('sk-proj-xxx')).toBe('openai')
    expect(inferProviderFromKey('AIzaXXX')).toBe('google')
  })

  it('modèle claude-* → Claude, y compris dans les vieux réglages sans provider', () => {
    expect(providerFromModel('claude-sonnet-5-5')).toBe('anthropic')
    expect(getProvider({ model: 'claude-haiku-5-5' })).toBe('anthropic')
    expect(getProvider({ model: 'gpt-5.4-mini' })).toBe('openai')
    expect(getProvider({ model: 'gemini-2.5-flash' })).toBe('google')
  })

  it('badge du chat : nom lisible des modèles Claude', () => {
    expect(modelLabel('claude-haiku-5-5')).toBe('Claude Haiku 5.5')
    expect(modelLabel('claude-sonnet-5-5')).toBe('Claude Sonnet 5.5')
  })

  it('défauts inchangés pour OpenAI, Haiku pour Claude', () => {
    expect(DEFAULT_MODEL.openai).toBe('gpt-5.4-mini')
    expect(DEFAULT_MODEL.anthropic).toBe('claude-haiku-5-5')
    expect(MODELS_BY_PROVIDER.anthropic.map(m => m.value)).toEqual(['claude-haiku-5-5', 'claude-sonnet-5-5'])
  })
})

// Parcourt tout le schéma et compte ce que Claude limite (au-delà → erreur 400
// "Schema is too complex") : 24 champs facultatifs, 16 champs à type multiple.
function audit(node: Record<string, unknown>, acc = { optional: 0, unions: 0, openObjects: 0 }) {
  if (Array.isArray(node.type) || 'anyOf' in node) acc.unions++
  if (node.type === 'object') {
    if (node.additionalProperties !== false) acc.openObjects++
    const props = node.properties as Record<string, Record<string, unknown>>
    const required = (node.required as string[]) ?? []
    for (const [name, child] of Object.entries(props)) {
      if (!required.includes(name)) acc.optional++
      audit(child, acc)
    }
  }
  if (node.type === 'array') audit(node.items as Record<string, unknown>, acc)
  return acc
}

describe('Schéma de sortie Claude', () => {
  it.each(['ht', 'ttc'] as const)('reste sous les limites de complexité (%s)', priceMode => {
    const acc = audit(buildAnthropicInvoiceSchema(priceMode))
    expect(acc.optional).toBeLessThanOrEqual(24)
    expect(acc.unions).toBeLessThanOrEqual(16)
    expect(acc.openObjects).toBe(0)
  })

  it('garde le contrat amount/amountKind : chaque ligne qualifie son montant', () => {
    const schema = buildAnthropicInvoiceSchema('ht')
    const line = schema.properties.items.items
    expect(line.required).toEqual(expect.arrayContaining(['amount', 'amountKind', 'quantity', 'vatRate']))
    expect((line.properties.amountKind as { enum?: string[] }).enum).toEqual([...AMOUNT_KINDS])
  })

  // Régression du 05/12/2026 : 16 champs facultatifs → « Schema is too complex »
  it('aucun champ facultatif : tout est obligatoire, "" ou [] si inconnu', () => {
    for (const priceMode of ['ht', 'ttc'] as const) {
      const acc = audit(buildAnthropicInvoiceSchema(priceMode))
      expect(acc.optional).toBe(0)
      expect(acc.unions).toBe(0)
    }
    const schema = buildAnthropicInvoiceSchema('ht')
    expect(schema.required).toEqual(expect.arrayContaining(['message', 'clientName', 'deposit', 'items']))
  })
})
