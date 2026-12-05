export type VatRate = 0 | 2.1 | 5.5 | 10 | 20

export interface LineItem {
  id: string
  description: string
  unit: string
  quantity: number
  unitPrice: number
  unitPriceTTC?: number
  vatRate: VatRate
}

export interface IssuerProfile {
  companyName: string
  legalForm: string
  address: string
  postalCode: string
  city: string
  phone: string
  email: string
  website: string
  siret: string
  siren: string
  apeNaf: string
  tvaNumber: string
  shareCapital: string
  rcsCity: string
  rcProInsurer: string
  rcProScope: string
  bankName: string
  iban: string
  bic: string
  priceMode?: PriceMode
}

export interface ClientInfo {
  companyName: string
  department: string
  contactName: string
  legalForm: string
  address: string
  addressLine2: string
  postalCode: string
  city: string
  phone: string
  email: string
  website: string
  siret: string
  siren: string
  apeNaf: string
  tvaNumber: string
  codeService: string
}

// Type de remise : pourcentage du HT, ou montant fixe en euros
export type DiscountType = 'percent' | 'amount'

export interface InvoiceData {
  number: string
  issueDate: string
  deliveryDate: string
  dueDate: string
  purchaseOrder: string
  paymentTerms: string
  notes: string
  deposit: number
  // Remise commerciale appliquée sur le total HT (0 = pas de remise)
  discount?: number
  discountType?: DiscountType
  items: LineItem[]
}

// Les 3 seules dates modifiables sur une facture finalisée (correction
// encadrée). Type partagé pour garantir le MÊME contrat entre le hook, la
// galerie et la fenêtre de correction — évite que 3 copies de la même forme
// finissent par diverger.
export interface InvoiceDateFields {
  issueDate: string
  deliveryDate: string
  dueDate: string
}

export interface InvoiceState {
  issuer: IssuerProfile
  client: ClientInfo
  invoice: InvoiceData
  counter: number
}

export type InvoiceStatus = 'brouillon' | 'finalisée'

export interface SavedInvoice {
  id: string
  issuer: IssuerProfile
  client: ClientInfo
  invoice: InvoiceData
  status: InvoiceStatus
  paymentStatus?: PaymentStatus
  createdAt: string
  updatedAt: string
}

export type AppView = 'DASHBOARD' | 'EDIT' | 'GALLERY' | 'QUOTE_EDIT' | 'QUOTE_GALLERY'

export type QuoteStatus = 'brouillon' | 'envoyé' | 'accepté' | 'refusé'

export interface QuoteData {
  number: string
  issueDate: string
  validityDays: number
  validUntil: string
  purchaseOrder: string
  notes: string
  // Remise commerciale appliquée sur le total HT (0 = pas de remise)
  discount?: number
  discountType?: DiscountType
  items: LineItem[]
}

export interface SavedQuote {
  id: string
  issuer: IssuerProfile
  client: ClientInfo
  quote: QuoteData
  status: QuoteStatus
  linkedInvoiceId?: string
  createdAt: string
  updatedAt: string
}

export type PaymentStatus = 'en_attente' | 'payee' | 'en_retard'

export interface ClientRecord {
  id: string
  companyName: string
  department: string
  contactName: string
  legalForm: string
  address: string
  addressLine2: string
  postalCode: string
  city: string
  phone: string
  email: string
  website: string
  siret: string
  siren: string
  apeNaf: string
  tvaNumber: string
  codeService: string
}

export interface ArticleTemplate {
  id: string
  description: string
  unit: string
  unitPrice: number
  vatRate: VatRate
}

export type PriceMode = 'ht' | 'ttc'

export type AIProvider = 'google' | 'openai' | 'anthropic'

export type GoogleModel = 'gemini-2.5-flash' | 'gemini-2.5-pro'
// gpt-5.4 / gpt-5.4-mini : generation actuelle (juin 2026), meilleure
// comprehension des demandes complexes (mails multi-sessions) que gpt-4o.
export type OpenAIModel = 'gpt-4o-mini' | 'gpt-4o' | 'gpt-5.4-mini' | 'gpt-5.4'
// Claude (Anthropic) : Haiku = rapide et très bon marché, Sonnet = plus précis.
export type AnthropicModel = 'claude-haiku-5-5' | 'claude-sonnet-5-5'
export type AIModel = GoogleModel | OpenAIModel | AnthropicModel

export interface AISettings {
  apiKey: string
  apiKeyValid?: boolean
  provider?: AIProvider
  model: AIModel
  priceMode: PriceMode
}

export interface ParsedInvoiceData {
  clientName: string
  clientDepartment?: string
  clientAddress?: string
  clientAddressLine2?: string
  clientPostalCode?: string
  clientCity?: string
  // Identifiants légaux du client que l'IA peut extraire d'un texte dicté
  // (utile pour un NOUVEAU client ; pour un client connu, on les reprend du carnet).
  clientSiret?: string
  clientSiren?: string
  clientTvaNumber?: string
  contactName?: string
  purchaseOrder?: string
  // Numéro du devis cité par le bon de commande (ex: "DEV-2026-035").
  // L'IA le recopie sans toucher aux prix ; ensuite reconcileWithQuote
  // (quoteComparison.ts) reprend le prix TTC du devis si le client l'a juste
  // arrondi en HT, et l'explique dans le chat avant « Appliquer ».
  quoteReference?: string
  codeService?: string
  notes?: string
  deposit?: number
  items: {
    description: string
    quantity: number
    unitPrice: number
    unitPriceTTC?: number
    vatRate: VatRate
  }[]
}
