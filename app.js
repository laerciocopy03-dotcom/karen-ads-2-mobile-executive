const STORAGE_KEY = "karen-ads-2-mobile-executive-v1";
const routes = ["executive", "hunter", "adlibrary", "meta-intelligence", "opportunities", "campaigns", "presell", "reports", "flook"];
const markets = ["Estados Unidos", "Reino Unido", "Canadá", "Austrália", "Alemanha / DACH", "Espanha / América Latina", "Japão", "Outro"];
let deferredInstallPrompt = null;

const emptyState = () => ({
  opportunities: [],
  campaigns: [],
  presells: [],
  hunts: [],
  hunterSearches: [],
  hunterResults: [],
  adLibrarySearches: [],
  producerEvents: [],
  flookTasks: [],
  flookInbox: [],
  activity: [],
  settings: { backendUrl: "https://karen-google-ads-api.laerciocopy03.workers.dev", wordpressUrl: "https://featuredproducts2.com", testBudgetCapUsd: 10 }
});

const COLLECTIONS = ["opportunities", "campaigns", "presells", "hunts", "hunterSearches", "hunterResults", "adLibrarySearches", "producerEvents", "flookTasks", "flookInbox", "activity"];
// Valida o estado carregado: coleções precisam ser arrays; se corrompido,
// volta ao padrão vazio em vez de quebrar a tela. Campanhas sempre PAUSADA.
function normalizeState(parsed) {
  const base = emptyState();
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return base;
  const out = { ...base };
  for (const col of COLLECTIONS) out[col] = Array.isArray(parsed[col]) ? parsed[col] : [];
  out.settings = { ...base.settings, ...(parsed.settings && typeof parsed.settings === "object" ? parsed.settings : {}) };
  if (!out.settings.backendUrl) out.settings.backendUrl = base.settings.backendUrl;
  out.campaigns = out.campaigns.map((c) => (c && typeof c === "object" ? { ...c, status: "PAUSADA" } : c));
  return out;
}

function loadState() {
  try {
    return normalizeState(JSON.parse(localStorage.getItem(STORAGE_KEY)));
  } catch {
    return emptyState();
  }
}
let state = loadState();

// Teto de orçamento de teste (USD/dia). Padrão US$ 10/dia — o valor já usado
// nas campanhas pausadas preparadas. Configurável em settings.testBudgetCapUsd;
// valores inválidos voltam ao padrão. Não é valor de mercado: é um limite de
// segurança local para testes, sem gastar nada.
function testBudgetCap() {
  const configured = Number(state.settings.testBudgetCapUsd);
  return Number.isFinite(configured) && configured > 0 ? configured : 10;
}

// Timeout de 15 s em todas as chamadas ao backend/WordPress (AbortController).
// Sem resposta nesse prazo, a ação falha com mensagem clara em vez de travar.
async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (error) {
    if (error && error.name === "AbortError") throw new Error("Tempo esgotado (15s) — o servidor não respondeu. Tente novamente.");
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
function fetchErrorMessage(error, fallback) {
  return error && typeof error.message === "string" && error.message.startsWith("Tempo esgotado") ? error.message : fallback;
}

// Status da API: só "CONFIGURADA" após checagem real de /api/google-ads/status.
// Por padrão (e sem confirmação do backend) mostra NÃO CONECTADA.
let apiStatusConfigured = false;
let apiStatusCheckedAt = 0;
async function refreshApiStatus() {
  const base = state.settings.backendUrl;
  if (!base || !document.getElementById("connectionStatus")) return;
  if (Date.now() - apiStatusCheckedAt < 60000) return; // não martelar o backend a cada render
  apiStatusCheckedAt = Date.now();
  try {
    const response = await fetchWithTimeout(`${base}/api/google-ads/status`);
    const data = await response.json().catch(() => ({}));
    apiStatusConfigured = response.ok && data.configured === true;
  } catch {
    apiStatusConfigured = false;
  }
  const el = document.getElementById("connectionStatus");
  if (el) el.textContent = apiStatusConfigured ? "FLOOK INTEGRADO · API CONFIGURADA" : "FLOOK INTEGRADO · API NÃO CONECTADA — VERIFICAR STATUS";
}

function saveState(message) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  if (message) toast(message);
}
function uid() {
  return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
function esc(value = "") {
  return String(value).replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[char]));
}
function money(value, currency = "USD") {
  const number = Number(value);
  if (!Number.isFinite(number) || value === "") return "—";
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency }).format(number);
}
function toast(message) {
  const el = document.getElementById("toast");
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.remove("show"), 3200);
}
function logActivity(text) {
  state.activity.unshift({ id: uid(), text, at: new Date().toISOString() });
  state.activity = state.activity.slice(0, 100);
}
function currentRoute() {
  const route = location.hash.replace("#", "");
  return routes.includes(route) ? route : "executive";
}
function go(route) {
  location.hash = route;
}
function optionList(values, selected = "") {
  return values.map((value) => `<option ${value === selected ? "selected" : ""}>${esc(value)}</option>`).join("");
}
function empty(title, text) {
  return `<div class="empty"><h3>${esc(title)}</h3><p>${esc(text)}</p></div>`;
}
function hasEvidenceNumber(value) {
  // "0" / 0 / vazio contam como ausentes: zero não é evidência.
  return value !== "" && value !== undefined && value !== null && Number(value) !== 0 && Number.isFinite(Number(value));
}
function scoreOpportunity(item) {
  let score = 0;
  if (hasEvidenceNumber(item.price)) score += 10;
  if (hasEvidenceNumber(item.commission)) score += 15;
  if (hasEvidenceNumber(item.epc)) score += 20;
  if (item.evidenceUrl) score += 15;
  if (item.affiliateUrl) score += 10;
  if (item.authorization === "Autorização escrita confirmada") score += 30;
  else if (item.authorization === "Autorização solicitada") score += 10;
  return Math.min(score, 100);
}
function classification(score, authorization) {
  // Tráfego pago negado pelo produtor: descartada, mesmo com score 100.
  if (authorization === "Não permitido") return "DESCARTADA";
  if (authorization !== "Autorização escrita confirmada") return "AGUARDAR AUTORIZAÇÃO";
  if (score >= 85) return "A";
  if (score >= 65) return "B";
  if (score >= 40) return "C";
  return "DESCARTADA";
}

// ---------- Gerador completo de campanhas (rascunho) ----------
// Funções puras: não tocam DOM nem salvam nada (exceto testBudgetCap,
// que lê o teto configurado em state). Podem ser testadas em Node com
// stubs de DOM — são funções globais neste arquivo.
// Regras de segurança (nunca inventar dados):
// - preço/comissão ausentes → "Não confirmado"; comissão por venda null.
// - sem autorização escrita → rascunho BLOQUEADO PARA ENVIO, mas gerável
//   localmente para revisão.
// - textos nunca prometem renda/emprego/clientes nem usam superlativos
//   não comprovados; termos bloqueados são filtrados e listados abaixo.
// - destino só HTTPS; orçamento acima do teto é barrado antes de salvar.
// - campanhas geradas entram sempre PAUSADA, humanApproved:false, Search
//   only, Display e parceiros de pesquisa desligados.
const BLOCKED_TERMS = [
  // Português — promessas proibidas
  "garantido", "garantia de renda", "ganhe $", "ganhe dinheiro", "dinheiro garantido",
  "renda garantida", "trabalho garantido", "emprego garantido", "clientes garantidos",
  "fique rico", "enriqueça", "milagre", "100% garantido", "sem risco", "lucro garantido",
  "renda fácil", "dinheiro fácil", "ganhe renda", "salário garantido", "ganhos garantidos",
  "resultados garantidos", "sucesso garantido",
  // Inglês — promessas proibidas
  "guaranteed", "guaranteed income", "make money fast", "get rich", "rich quick",
  "guaranteed job", "guaranteed work", "guaranteed clients", "miracle",
  "earn $", "make $", "guaranteed profit", "risk-free profit", "easy money",
  "passive income guaranteed", "no risk", "100% profit", "guaranteed results",
  "guaranteed success", "earn money fast"
];
function containsBlockedTerm(text) {
  const hay = String(text || "").toLowerCase();
  return BLOCKED_TERMS.filter((term) => hay.includes(term.toLowerCase()));
}
function shortProductName(name, maxLen = 22) {
  const clean = String(name || "").trim().replace(/\s+/g, " ");
  if (!clean) return "";
  if (clean.length <= maxLen) return clean;
  const words = clean.split(" ");
  let out = "";
  for (const word of words) {
    const next = out ? `${out} ${word}` : word;
    if (next.length > maxLen) break;
    out = next;
  }
  return out || clean.slice(0, maxLen);
}
function fitToLength(text, maxLen) {
  const clean = String(text || "").trim().replace(/\s+/g, " ");
  if (clean.length <= maxLen) return clean;
  const cut = clean.slice(0, maxLen);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > 10 ? cut.slice(0, lastSpace) : cut).trim();
}
function campaignLanguage(opportunity) {
  const market = String(opportunity?.market || "");
  return ["Estados Unidos", "Reino Unido", "Canadá", "Austrália"].includes(market) ? "en" : "pt";
}
// Ângulo/dor em português não entra em anúncio em inglês (e vice-versa não
// é detectável com segurança — em PT o texto entra como cadastrado).
function textMatchesCampaignLanguage(text, lang) {
  if (lang !== "en") return true;
  return !/[à-úÀ-Ú]/.test(String(text || "")) && !/\b(para|com|em|por|que|seu|sua|seus|suas|não|mais|muito|como|quando|onde|sem|sobre|entre|pela|pelo|pelas|pelos|das|dos|nas|nos|aos|uma|uns|umas|ser|são|ter|está|estão)\b/i.test(String(text || ""));
}
const HEADLINE_TEMPLATES = {
  en: [
    (n) => `${n} — Official Site`,
    (n) => `Buy ${n} Online`,
    (n) => `${n} — Learn More`,
    (n) => `See How ${n} Works`,
    (n) => `Discover ${n} Today`,
    (n) => `Get Started With ${n}`,
    (n) => `Try ${n} Now`,
    (n, a) => (a ? `${n} For ${a}` : null),
    (n) => `How ${n} Can Help`,
    (n) => `Explore ${n} Now`,
    (n) => `${n} — Official Page`,
    (n) => `Learn About ${n}`,
    (n) => `${n} — Get Details`,
    (n) => `Start With ${n} Today`,
    (n) => `${n} — See Details`
  ],
  pt: [
    (n) => `${n} — Site Oficial`,
    (n) => `Comprar ${n} Online`,
    (n) => `${n} — Saiba Mais`,
    (n) => `Veja Como ${n} Funciona`,
    (n) => `Conheça ${n} Hoje`,
    (n) => `Comece Com ${n}`,
    (n) => `Teste ${n} Agora`,
    (n, a) => (a ? `${n} Para ${a}` : null),
    (n) => `Como ${n} Pode Ajudar`,
    (n) => `Explore ${n} Agora`,
    (n) => `${n} — Página Oficial`,
    (n) => `Saiba Mais Sobre ${n}`,
    (n) => `${n} — Veja Detalhes`,
    (n) => `Comece Hoje Com ${n}`,
    (n) => `${n} — Detalhes`
  ]
};
const HEADLINE_FALLBACKS = {
  en: ["Learn More Today", "See Details Here", "Find Out More", "Get The Details", "Visit The Official Page"],
  pt: ["Saiba Mais Hoje", "Veja Os Detalhes", "Descubra Mais", "Confira Os Detalhes", "Visite A Página Oficial"]
};
function generateDescriptions(opportunity, lang, name) {
  const price = hasEvidenceNumber(opportunity.price) ? money(opportunity.price) : null;
  const templates = lang === "en" ? [
    `Discover ${name} — see how it works. Official page, full details.`,
    price ? `${name} from ${price}. Learn what it offers and how to start.` : `Learn what ${name} offers and how to get started today.`,
    `${name} — official page. Check the details before you decide.`,
    `See how ${name} works. Visit the official site to learn more.`
  ] : [
    `Conheça ${name} — veja como funciona. Página oficial, detalhes.`,
    price ? `${name} a partir de ${price}. Veja o que oferece e como começar.` : `Saiba o que ${name} oferece e como começar hoje.`,
    `${name} — página oficial. Confira os detalhes antes de decidir.`,
    `Veja como ${name} funciona. Visite o site oficial e saiba mais.`
  ];
  const out = [];
  for (const template of templates) {
    const text = fitToLength(template, 90);
    if (!text || containsBlockedTerm(text).length) continue;
    if (!out.includes(text)) out.push(text);
  }
  const fallbacks = lang === "en"
    ? ["Learn more on the official page. Details, pricing and how it works.", "Visit the official page to see the details and get started."]
    : ["Saiba mais na página oficial. Detalhes, preço e como funciona.", "Visite a página oficial para ver os detalhes e começar."];
  let i = 0;
  while (out.length < 4 && i < fallbacks.length) { const t = fitToLength(fallbacks[i++], 90); if (t && !out.includes(t)) out.push(t); }
  return out.slice(0, 4);
}
function generateAdCopy(opportunity) {
  const lang = campaignLanguage(opportunity);
  const fullName = String(opportunity.name || "").trim();
  const audience = shortProductName(opportunity.audience, 14);
  const candidates = [];
  const push = (text) => {
    if (!text) return;
    const fitted = String(text).trim().replace(/\s+/g, " ");
    if (!fitted || fitted.length > 30) return;
    if (containsBlockedTerm(fitted).length) return;
    if (!candidates.includes(fitted)) candidates.push(fitted);
  };
  // Tenta o nome completo e versões cada vez mais curtas, para o título
  // caber inteiro em 30 caracteres sem cortar palavra no meio.
  const build = (make) => {
    for (const len of [25, 22, 18, 14, 10]) {
      const n = shortProductName(fullName, len);
      if (!n) continue;
      const text = make(n, audience);
      if (text && text.length <= 30 && !containsBlockedTerm(text).length) return text;
    }
    return null;
  };
  // Ângulo registrado na oportunidade: tem prioridade (só entra inteiro,
  // ≤30 caracteres; nada de corte no meio da frase) e só no idioma da
  // campanha — ângulo em PT não entra em anúncio em EN.
  if (opportunity.angle && textMatchesCampaignLanguage(opportunity.angle, lang)) {
    push(opportunity.angle);
    push(build((n) => `${n} — ${shortProductName(opportunity.angle, 12)}`));
  }
  HEADLINE_TEMPLATES[lang].forEach((fn) => push(build(fn)));
  let i = 0;
  while (candidates.length < 15 && i < HEADLINE_FALLBACKS[lang].length) push(HEADLINE_FALLBACKS[lang][i++]);
  return {
    headlines: candidates.slice(0, 15),
    descriptions: generateDescriptions(opportunity, lang, shortProductName(fullName, 25))
  };
}
const KEYWORD_STOPWORDS = new Set([
  "a", "an", "the", "and", "or", "for", "to", "of", "in", "on", "with", "how", "what", "is", "are", "you", "your", "that", "this", "from", "como", "para", "com", "que", "se", "um", "uma", "uns", "umas", "por", "ao", "aos", "da", "do", "das", "dos", "em", "na", "no", "nas", "nos", "seu", "sua", "mais", "muito", "sem", "sobre", "entre", "quando", "onde", "pela", "pelo", "pelas", "pelos", "ser", "são", "ter", "não", "sim"
]);
function extractTopicWords(text, max = 3) {
  return String(text || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length >= 3 && !KEYWORD_STOPWORDS.has(w)).filter((w, i, arr) => arr.indexOf(w) === i).slice(0, max);
}
// Brand bidding: SÓ com opt-in explícito na oportunidade
// (brandBiddingAllowed === true, a ser marcado somente com autorização
// escrita do produtor). Por padrão a marca NÃO entra nas keywords: vários
// produtores (ex: Job Hunter) proíbem bidding na marca e em cupons. O nome
// do produto pode aparecer no texto do anúncio (afiliado promovendo a
// própria oferta), mas nunca como palavra-chave sem essa autorização.
function brandBiddingAllowed(opportunity) {
  return opportunity && opportunity.brandBiddingAllowed === true;
}
function generateKeywordGroups(opportunity) {
  const lang = campaignLanguage(opportunity);
  const short = shortProductName(opportunity.name, 25);
  const brandAllowed = brandBiddingAllowed(opportunity);
  const topicWords = extractTopicWords(`${opportunity.pain || ""} ${opportunity.angle || ""}`, 2);
  const topic = topicWords.join(" ");
  const buy = brandAllowed ? (lang === "en" ? [
    { match: "EXATA", text: `[buy ${short}]` },
    { match: "EXATA", text: `[${short} price]` },
    { match: "FRASE", text: `"buy ${short} online"` },
    { match: "FRASE", text: `"${short} official"` }
  ] : [
    { match: "EXATA", text: `[comprar ${short}]` },
    { match: "EXATA", text: `[${short} preço]` },
    { match: "FRASE", text: `"comprar ${short} online"` },
    { match: "FRASE", text: `"${short} oficial"` }
  ]) : (topic ? (lang === "en" ? [
    { match: "EXATA", text: `[buy ${topic}]` },
    { match: "FRASE", text: `"${topic} online"` }
  ] : [
    { match: "EXATA", text: `[comprar ${topic}]` },
    { match: "FRASE", text: `"${topic} online"` }
  ]) : []);
  const painText = String(opportunity.pain || "");
  // Dor em outro idioma que o da campanha: não misturar idiomas nas
  // palavras-chave — o grupo fica vazio com a orientação de traduzir.
  const painMismatch = lang === "en" && !textMatchesCampaignLanguage(painText, lang);
  const painWords = painMismatch ? [] : extractTopicWords(painText, 3);
  const problem = painWords.map((w) => lang === "en"
    ? { match: "FRASE", text: `"how to ${w}"` }
    : { match: "FRASE", text: `"como ${w}"` });
  const solution = brandAllowed ? (lang === "en" ? [
    { match: "EXATA", text: `[${short}]` },
    { match: "EXATA", text: `[${short} official]` },
    { match: "FRASE", text: `"${short} official site"` },
    { match: "FRASE", text: `"what is ${short}"` }
  ] : [
    { match: "EXATA", text: `[${short}]` },
    { match: "EXATA", text: `[${short} oficial]` },
    { match: "FRASE", text: `"${short} site oficial"` },
    { match: "FRASE", text: `"o que é ${short}"` }
  ]) : [];
  return [
    { id: "compra", name: "Intenção de compra", rationale: brandAllowed ? "Quem busca comprar ou saber o preço já está perto da decisão — maior intenção, menor volume." : (topic ? `Sem marca nas keywords (brand bidding não autorizado) — intenção de compra genérica sobre o tema: ${topic}.` : "Sem marca nas keywords (brand bidding não autorizado) e sem tema registrado — cadastre a dor/ângulo para gerar este grupo."), keywords: buy },
    { id: "problema", name: "Problema", rationale: painMismatch ? "Dor registrada em português e a campanha é em inglês — traduza a dor na oportunidade para gerar este grupo." : painWords.length ? `Palavras extraídas da dor registrada na oportunidade: ${painWords.join(", ")}. Sem dor registrada, o grupo fica vazio.` : "Dor não registrada na oportunidade — grupo vazio. Cadastre a dor para gerar este grupo.", keywords: problem },
    { id: "solucao", name: "Solução / nome do produto", rationale: brandAllowed ? "Busca direta pelo nome da própria oferta — brand bidding autorizado por escrito nesta oportunidade." : "Marca NÃO incluída nas keywords — brand bidding não autorizado nesta oportunidade. Ative brandBiddingAllowed somente com autorização escrita do produtor.", keywords: solution }
  ];
}
// Negativas: adaptadas ao produto por palavras da ficha, sem inventar.
// Base bilíngue cobre grátis/pirata, login/suporte, reembolso e emprego/vaga.
const NEGATIVE_KEYWORDS_BASE = [
  "free", "grátis", "gratuito", "gratis", "torrent", "crack", "pirata", "pirated",
  "download pirata", "download free", "login", "sign in", "entrar", "suporte", "support",
  "atendimento", "customer service", "reembolso", "refund", "emprego", "vaga", "vagas",
  "trabalho", "job", "jobs", "employment", "vacancy", "hiring", "salário", "salary", "contratação"
];
function generateNegativeKeywords(opportunity) {
  const list = [...NEGATIVE_KEYWORDS_BASE];
  // Sem autorização de brand bidding, a própria marca vira negativa —
  // bloqueia qualquer lance acidental na marca ou em cupons do produto.
  if (!brandBiddingAllowed(opportunity) && opportunity.name) {
    list.push(String(opportunity.name).toLowerCase(), shortProductName(opportunity.name, 25).toLowerCase());
  }
  const text = `${opportunity.name || ""} ${opportunity.angle || ""} ${opportunity.audience || ""}`.toLowerCase();
  if (/software|app|curso|tool|kit|system|sistema|programa/.test(text)) list.push("crack download", "serial", "keygen");
  if (/curso|training|treinamento|aula/.test(text)) list.push("curso grátis", "free course");
  return [...new Set(list)];
}
function resolveFinalUrl(opportunity) {
  const candidates = [
    { url: opportunity.affiliateUrl, source: "link de afiliado cadastrado" },
    { url: opportunity.evidenceUrl, source: "URL da evidência" }
  ];
  for (const candidate of candidates) {
    const url = String(candidate.url || "").trim();
    if (/^https:\/\//i.test(url)) return { url, source: candidate.source, warning: "" };
  }
  return { url: "", source: "", warning: "Sem URL HTTPS oficial confirmada — destino vazio. Informe a página oficial ou a presell antes de enviar." };
}
function commissionPerSale(price, commissionPct) {
  if (!hasEvidenceNumber(price) || !hasEvidenceNumber(commissionPct)) return null;
  return Number(price) * Number(commissionPct) / 100;
}
// Calculadora: comissão real por venda, CPA máximo = 70% da comissão,
// CPC máximo por cenário de conversão DECLARADO (1%, 2%, 5%) — sempre
// rotulado ESTIMATIVA, nunca dado real, porque a conversão não é conhecida.
// Ponto de equilíbrio: vendas para cobrir o preço (preço/comissão) e
// vendas para cobrir um dia de teste (orçamento/comissão).
function campaignCalculator(opportunity, dailyBudget) {
  const cap = testBudgetCap();
  const price = hasEvidenceNumber(opportunity.price) ? Number(opportunity.price) : null;
  const commissionPct = hasEvidenceNumber(opportunity.commission) ? Number(opportunity.commission) : null;
  const commission = commissionPerSale(opportunity.price, opportunity.commission);
  const requested = Number(dailyBudget);
  const budgetBlocked = Number.isFinite(requested) && requested > cap;
  const budget = Number.isFinite(requested) && requested > 0 ? Math.min(requested, cap) : cap;
  const maxCpa = commission != null ? commission * 0.7 : null;
  const scenarios = [1, 2, 5].map((ratePct) => ({
    conversionRatePct: ratePct,
    maxCpc: maxCpa != null ? maxCpa * ratePct / 100 : null,
    label: "ESTIMATIVA — sem dados reais de CPC/conversão"
  }));
  return {
    price, commissionPct,
    commissionPerSale: commission,
    commissionPerSaleLabel: commission != null ? money(commission) : "Não confirmado",
    maxCpa,
    maxCpaLabel: maxCpa != null ? money(maxCpa) : "Não confirmado",
    cpcScenarios: scenarios,
    breakEvenSalesPerPrice: commission != null && price != null ? price / commission : null,
    salesToCoverTestDay: commission != null ? budget / commission : null,
    dailyBudget: budget,
    budgetCap: cap,
    budgetBlocked,
    projectionLabel: "ESTIMATIVA — sem dados reais de CPC/conversão"
  };
}
function generateCampaignDraft(opportunity, options = {}) {
  const authorized = opportunity.authorization === "Autorização escrita confirmada";
  const ad = generateAdCopy(opportunity);
  const keywordGroups = generateKeywordGroups(opportunity);
  const negatives = generateNegativeKeywords(opportunity);
  const finalUrl = resolveFinalUrl(opportunity);
  const calculator = campaignCalculator(opportunity, options.dailyBudget);
  const allKeywords = keywordGroups.flatMap((g) => g.keywords);
  return {
    name: `${opportunity.name} — Search Paused`,
    opportunityId: opportunity.id,
    market: opportunity.market || "Estados Unidos",
    language: campaignLanguage(opportunity),
    status: "PAUSADA",
    humanApproved: false,
    generatedBy: "campaign-generator",
    generatedAt: new Date().toISOString(),
    blockedForSending: !authorized,
    blockReason: authorized ? "" : "BLOQUEADO PARA ENVIO — AGUARDAR AUTORIZAÇÃO",
    authorization: opportunity.authorization || "Não verificado",
    dailyBudget: calculator.dailyBudget,
    budgetCap: calculator.budgetCap,
    budgetBlocked: calculator.budgetBlocked,
    destination: finalUrl.url,
    destinationSource: finalUrl.source,
    destinationWarning: finalUrl.warning,
    keywords: allKeywords,
    keywordGroups,
    negatives,
    headlines: ad.headlines,
    descriptions: ad.descriptions,
    calculator,
    presellSuggestion: buildPresellDraft(opportunity),
    notes: [
      "Rascunho gerado localmente pelo gerador de campanhas — nada enviado, nada ativado.",
      authorized ? "Autorização escrita confirmada na oportunidade." : "Sem autorização escrita confirmada — rascunho BLOQUEADO PARA ENVIO até autorização escrita.",
      brandBiddingAllowed(opportunity) ? "Brand bidding autorizado por escrito nesta oportunidade (keywords com a marca)." : "Keywords SEM a marca — brand bidding não autorizado; a marca entrou como negativa.",
      finalUrl.warning || `Destino: ${finalUrl.url} (${finalUrl.source}).`,
      `Rede: somente Search. Display e parceiros de pesquisa desligados.`,
      `Orçamento de teste: US$ ${calculator.dailyBudget}/dia (teto US$ ${calculator.budgetCap}/dia).`
    ].join("\n")
  };
}
function campaignDraftToRecord(draft) {
  const keywordLines = draft.keywords.map((k) => k.text).join("\n");
  return {
    name: draft.name,
    opportunityId: draft.opportunityId,
    market: draft.market,
    dailyBudget: draft.dailyBudget,
    destination: draft.destination,
    keywords: keywordLines,
    negatives: draft.negatives.join("\n"),
    headlines: draft.headlines.join("\n"),
    descriptions: draft.descriptions.join("\n"),
    ads: `Anúncio responsivo gerado (${draft.headlines.length} títulos, ${draft.descriptions.length} descrições). Idioma: ${draft.language === "en" ? "inglês" : "português"}.`,
    notes: draft.notes,
    status: "PAUSADA",
    humanApproved: false,
    generatedBy: "campaign-generator",
    generatedAt: draft.generatedAt,
    blockedForSending: draft.blockedForSending,
    blockReason: draft.blockReason,
    keywordGroups: draft.keywordGroups,
    calculator: draft.calculator
  };
}
// Validação no cliente ANTES de pedir a chave da API: orçamento>0, dentro
// do teto, URL HTTPS, keywords, 3–15 títulos (≤30 caracteres), 2–4
// descrições (≤90 caracteres) e nenhum termo bloqueado nos textos.
function validateCampaignLocal(item) {
  const errors = [];
  // Palavras-chave: vírgula ou quebra de linha. Títulos/descrições: só
  // quebra de linha — vírgula faz parte do texto do anúncio.
  const lines = (value) => String(value || "").split(/\n|,/).map((entry) => entry.trim()).filter(Boolean);
  const textLines = (value) => String(value || "").split(/\n/).map((entry) => entry.trim()).filter(Boolean);
  if (!(Number(item.dailyBudget) > 0)) errors.push("orçamento precisa ser maior que zero");
  if (Number(item.dailyBudget) > testBudgetCap()) errors.push(`orçamento de teste acima do teto de US$ ${testBudgetCap()}/dia`);
  if (!/^https:\/\//.test(item.destination || "")) errors.push("destino precisa ser uma URL HTTPS");
  if (!lines(item.keywords).length) errors.push("informe ao menos uma palavra-chave");
  const headlines = textLines(item.headlines);
  if (headlines.length < 3 || headlines.length > 15) errors.push("títulos: de 3 a 15");
  if (headlines.some((h) => h.length > 30)) errors.push("título acima de 30 caracteres");
  const descriptions = textLines(item.descriptions);
  if (descriptions.length < 2 || descriptions.length > 4) errors.push("descrições: de 2 a 4");
  if (descriptions.some((d) => d.length > 90)) errors.push("descrição acima de 90 caracteres");
  const blocked = containsBlockedTerm([item.headlines, item.descriptions, item.ads, item.notes].filter(Boolean).join("\n"));
  if (blocked.length) errors.push(`termo bloqueado nos textos: ${[...new Set(blocked)].join(", ")}`);
  return errors;
}

// ---------- Painel Executivo ↔ backend Worker (v21) ----------
// O backend (Worker) já persiste os resultados da pesquisa automática
// (cron 11:00 e 23:00 UTC = 08:00 e 20:00 BRT) e expõe GET
// /api/hunter/results (público, só leitura). O frontend busca esses
// resultados ao abrir o Painel Executivo ou o Global Hunter e prefere
// os dados do backend quando disponíveis. Os dados ficam só nesta
// sessão, na variável backendHunter abaixo — NUNCA vão para o
// localStorage (state é persistido por saveState, então guardar aqui
// faria o backend parecer dado local). Sem backend, tudo continua
// local — nenhum número é inventado e a tela não quebra.
const HUNTER_CRON = "0 11,23 * * *";
const HUNTER_CRON_HOURS_UTC = [11, 23];
const BACKEND_HUNTER_CACHE_MS = 5 * 60 * 1000;
let backendHunter = { status: "unknown", fetchedAt: null, lastSearchAt: null, nextSearchAt: null, cron: HUNTER_CRON, results: [], history: [], radar: null, error: null, httpStatus: null };
let backendHunterLoading = false;
let backendHunterLoadedAt = 0;
let backendHunterLastAttemptAt = 0;

// Próximo slot do cron (11:00 ou 23:00 UTC = 08:00 ou 20:00 BRT) após
// a data dada. Pura e testável; espelha hunterNextSearchAt do Worker
// (o slot precisa ser ESTRITAMENTE após a data — se a data cai em cima
// do slot, vale o próximo).
function hunterNextCronSlot(fromDate) {
  const from = fromDate instanceof Date ? fromDate : new Date(fromDate || Date.now());
  for (const h of HUNTER_CRON_HOURS_UTC) {
    const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate(), h, 0, 0));
    if (d.getTime() > from.getTime()) return d;
  }
  return new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate() + 1, HUNTER_CRON_HOURS_UTC[0], 0, 0));
}
// Data/hora em BRT (America/Sao_Paulo), explícita — igual ao fuso do usuário.
function formatBRT(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

// Mescla resultados do backend com os locais, sem duplicar:
// chave = produto + produtor + data do lançamento (mesma regra do
// hunterPersistKey do Worker). Em conflito, o backend vence.
function hunterMergeResults(backendResults, localResults) {
  const key = (r) => [String(r.name || "").toLowerCase(), String(r.producer || "").toLowerCase(), String(r.launchDate || "").slice(0, 10)].join("|");
  const seen = new Set();
  const out = [];
  for (const r of Array.isArray(backendResults) ? backendResults : []) { const k = key(r); if (!seen.has(k)) { seen.add(k); out.push(r); } }
  for (const r of Array.isArray(localResults) ? localResults : []) { const k = key(r); if (!seen.has(k)) { seen.add(k); out.push(r); } }
  return out;
}

// Dados efetivos do Hunter: backend quando status ok, senão só local.
// source: "backend" | "local". Campanhas prontas continuam locais.
function hunterEffectiveData() {
  const localResults = state.hunterResults || [];
  const localSearches = state.hunterSearches || [];
  if (backendHunter.status === "ok") {
    const backendResults = Array.isArray(backendHunter.results) ? backendHunter.results : [];
    const backendHistory = Array.isArray(backendHunter.history) ? backendHunter.history : [];
    const results = hunterMergeResults(backendResults, localResults);
    // Histórico: backend primeiro; pesquisas manuais deste aparelho que
    // ainda não estão no backend entram sem duplicar (mesmo searchedAt).
    const seenAt = new Set(backendHistory.map((s) => s.searchedAt));
    const searches = [...backendHistory, ...localSearches.filter((s) => !seenAt.has(s.searchedAt))]
      .sort((a, b) => new Date(b.searchedAt) - new Date(a.searchedAt));
    const lastSearchAt = searches.length ? searches[0].searchedAt : (backendHunter.lastSearchAt || null);
    const nextSearchAt = backendHunter.nextSearchAt || hunterNextCronSlot(lastSearchAt ? new Date(lastSearchAt) : new Date()).toISOString();
    return { source: "backend", results, searches, lastSearchAt, nextSearchAt, backendCount: backendResults.length, localExtraCount: results.length - backendResults.length, lastSearch: searches[0] || null };
  }
  const lastSearchAt = (localSearches[0] && localSearches[0].searchedAt) || null;
  const nextSearchAt = hunterNextCronSlot(lastSearchAt ? new Date(lastSearchAt) : new Date()).toISOString();
  return { source: "local", results: localResults, searches: localSearches, lastSearchAt, nextSearchAt, backendCount: 0, localExtraCount: localResults.length, lastSearch: localSearches[0] || null };
}

// Busca GET /api/hunter/results no Worker (mesma base de
// /api/google-ads/status: state.settings.backendUrl). Só leitura, sem
// chave, timeout de 15 s. Falha (404/503/rede/timeout) NÃO quebra a
// tela: marca unavailable e o painel segue com os dados locais.
// Re-renderiza a rota atual ao concluir. Limitada a 1 tentativa a cada
// 5 minutos (force=true ignora o limite — uso manual).
async function loadBackendHunter(force = false) {
  const base = (state.settings.backendUrl || "").replace(/\/$/, "");
  if (!base) {
    backendHunter = { ...backendHunter, status: "unavailable", error: "URL do backend não configurada" };
    return backendHunter;
  }
  if (backendHunterLoading) return backendHunter;
  if (!force && Date.now() - backendHunterLastAttemptAt < BACKEND_HUNTER_CACHE_MS) return backendHunter;
  backendHunterLoading = true;
  backendHunterLastAttemptAt = Date.now();
  try {
    const response = await fetchWithTimeout(`${base}/api/hunter/results`, {}, 15000);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      backendHunter = { status: "unavailable", fetchedAt: new Date().toISOString(), lastSearchAt: null, nextSearchAt: null, cron: HUNTER_CRON, results: [], history: [], radar: null, error: data.error || `HTTP ${response.status}`, httpStatus: response.status };
    } else {
      // O radar já vem dentro de /results; não há fetch extra a /radar.
      backendHunter = { status: "ok", fetchedAt: new Date().toISOString(), lastSearchAt: data.lastSearchAt || null, nextSearchAt: data.nextSearchAt || null, cron: data.cron || HUNTER_CRON, results: Array.isArray(data.results) ? data.results : [], history: Array.isArray(data.history) ? data.history : [], radar: data.radar || null, error: null, httpStatus: 200, message: data.message || "" };
      backendHunterLoadedAt = Date.now();
    }
  } catch (error) {
    backendHunter = { status: "unavailable", fetchedAt: new Date().toISOString(), lastSearchAt: null, nextSearchAt: null, cron: HUNTER_CRON, results: [], history: [], radar: null, error: fetchErrorMessage(error, "Não foi possível alcançar o backend"), httpStatus: null };
  } finally {
    backendHunterLoading = false;
  }
  if (["executive", "hunter"].includes(currentRoute())) render();
  return backendHunter;
}

// Aviso honesto quando o backend não devolve os resultados. Texto
// exato para 404/503; rede/timeout tem variante própria (sem HTTP).
function backendHunterWarning() {
  if (backendHunter.status !== "unavailable") return "";
  const s = backendHunter.httpStatus;
  if (s === 404) return "Backend ainda não tem os resultados da pesquisa automática (HTTP 404) — mostrando só os dados locais deste aparelho; nenhum dado foi inventado. Cron configurado para 08:00 e 20:00 BRT, mas o Worker ao vivo ainda não tem o endpoint (deploy pendente).";
  if (s === 503) return "Backend ainda não tem os resultados da pesquisa automática (HTTP 503) — mostrando só os dados locais deste aparelho; nenhum dado foi inventado. O Worker respondeu, mas o banco de resultados (KV) ainda não está configurado.";
  if (s) return `Backend ainda não tem os resultados da pesquisa automática (HTTP ${s}) — mostrando só os dados locais deste aparelho; nenhum dado foi inventado.`;
  return "Não foi possível alcançar o backend (erro de rede ou tempo esgotado) — mostrando só os dados locais deste aparelho; nenhum dado foi inventado.";
}

// Linha única da próxima pesquisa, usada pelo Painel Executivo e pelo
// Hunter: próximo slot 08:00 ou 20:00 BRT após a última pesquisa
// (ou após agora, sem pesquisa anterior). Nunca "última + 24h" e nunca
// "não agendada; a pesquisa é manual".
function hunterNextSearchText() {
  const next = hunterNextSearch();
  if (!next) return "Próxima pesquisa automática: não calculada — cron 08:00 e 20:00 BRT.";
  return `Próxima pesquisa automática: ${formatBRT(next)} (cron 08:00 e 20:00 BRT — ativo após o deploy do Worker)`;
}

// ---------- Painel Executivo — resumo do Hunter automático ----------
// Prefere os dados do backend (pesquisa automática do Worker) quando
// disponíveis; senão, deriva tudo dos registros locais
// (state.hunterResults, state.hunterSearches, state.opportunities,
// state.campaigns). Nenhum número é inventado: sem pesquisa, os
// contadores mostram 0 com o motivo. "Descobertas hoje" = ofertas novas
// nas pesquisas feitas hoje (soma do newCount das pesquisas do dia);
// "próxima pesquisa" = próximo slot do cron 08:00/20:00 BRT após a
// última pesquisa. Campanhas prontas continuam 100% locais.
function hunterSearchesToday() {
  const today = new Date().toDateString();
  return hunterEffectiveData().searches.filter((s) => s.searchedAt && new Date(s.searchedAt).toDateString() === today);
}
function hunterNextSearch() {
  // Unificado com o cron real do Worker: próximo slot 08:00 ou 20:00 BRT
  // (11:00/23:00 UTC) após a última pesquisa. Prefere o nextSearchAt
  // calculado pelo backend quando disponível; sem backend, calcula com
  // a mesma regra (hunterNextCronSlot). Sempre retorna uma data.
  const data = hunterEffectiveData();
  return data.nextSearchAt ? new Date(data.nextSearchAt) : null;
}
function hunterBestOffers(limit = 5, results) {
  const list = results || hunterEffectiveData().results;
  const saleValue = (r) => (r.price != null && r.commissionPct != null ? Number(r.price) * Number(r.commissionPct) / 100 : 0);
  return list.filter((r) => r.classification === "B").sort((a, b) => saleValue(b) - saleValue(a)).slice(0, limit);
}
function hunterUpcoming(days = 7, results) {
  const list = results || hunterEffectiveData().results;
  const now = Date.now();
  // DESCARTADO (adulto/cassino/apostas) não é lançamento a acompanhar.
  return list.filter((r) => r.classification !== "DESCARTADO" && r.launchDate && new Date(r.launchDate).getTime() >= now && new Date(r.launchDate).getTime() - now <= days * 864e5).sort((a, b) => new Date(a.launchDate) - new Date(b.launchDate));
}
function executiveReadyCampaigns() {
  // Pronta para aprovação = campanha com aprovação local registrada E
  // oportunidade com autorização escrita confirmada. Sem autorização
  // escrita, nenhuma campanha está pronta — por construção, hoje é 0.
  return state.campaigns.filter((c) => {
    if (!c.humanApproved) return false;
    const opp = state.opportunities.find((o) => o.id === c.opportunityId);
    return opp && opp.authorization === "Autorização escrita confirmada";
  });
}
function executiveBlockedCount(results) {
  const list = results || hunterEffectiveData().results;
  const hunterBlocked = list.filter((r) => r.authorization !== "Autorização escrita confirmada").length;
  const oppBlocked = state.opportunities.filter((o) => o.authorization !== "Autorização escrita confirmada").length;
  return { hunterBlocked, oppBlocked, total: hunterBlocked + oppBlocked };
}
// ---------- Biblioteca de Anúncios (v22) ----------
// A Biblioteca de Anúncios da Meta (Facebook/Instagram) é pública e
// sem login; o Google Ads Transparency Center também é público.
// NÃO existe API gratuita da Meta Ads Library sem app aprovado, e a
// página da Biblioteca é JS — fetch simples não devolve a lista de
// anúncios. Por isso a KAREN NÃO lê os anúncios automaticamente: ela
// só monta os links de busca; a leitura acontece na própria Biblioteca,
// aberta no navegador do celular. Lá aparecem anunciante/página, data
// de início ("Started running on"), texto, mídia e link de destino —
// é de lá que saem link e data de lançamento. Nada aqui é inventado:
// preço, comissão e data sem comprovação ficam "Não confirmado".
// Funções puras e testáveis; espelham buildAdLibraryLinks do Worker.
const AD_LIBRARY_COUNTRIES = ["BR", "US", "GB", "CA", "AU", "DE", "ALL"];
const AD_LIBRARY_KINDS = ["Webinar", "Workshop", "Live", "Lançamento", "Curso", "Masterclass", "Desafio"];
const AD_LIBRARY_QUICK = [
  { term: "webinar", country: "BR" },
  { term: "webinar", country: "US" },
  { term: "workshop", country: "BR" },
  { term: "workshop", country: "US" },
  { term: "live", country: "BR" },
  { term: "live", country: "US" },
  { term: "masterclass gratuita", country: "BR" },
  { term: "masterclass gratuita", country: "US" },
  { term: "desafio gratuito", country: "BR" },
  { term: "desafio gratuito", country: "US" }
];
function buildAdLibraryMetaUrl({ term = "", country = "BR", exact = false, status = "active" } = {}) {
  const q = String(term || "").trim();
  const searchTerm = exact && q ? `"${q}"` : q;
  const params = new URLSearchParams({
    active_status: status === "all" ? "all" : "active",
    ad_type: "all",
    country: AD_LIBRARY_COUNTRIES.includes(country) ? country : "BR",
    media_type: "all",
    q: searchTerm,
    search_type: exact ? "keyword_exact_phrase" : "keyword_unordered"
  });
  return `https://www.facebook.com/ads/library/?${params.toString()}`;
}
function buildAdLibraryGoogleUrl({ country = "BR" } = {}) {
  // O Transparency Center não aceita busca por palavra-chave na URL:
  // abre o centro (com a região, quando informada) e o termo é buscado
  // lá dentro, por anunciante ou palavra-chave.
  const region = AD_LIBRARY_COUNTRIES.includes(country) && country !== "ALL" ? country : "";
  return region ? `https://adstransparency.google.com/?region=${region}` : "https://adstransparency.google.com/";
}
function buildAdLibraryLinks(input = {}) {
  const term = String(input.term || "").trim();
  const kind = AD_LIBRARY_KINDS.includes(input.kind) ? input.kind : "";
  const country = AD_LIBRARY_COUNTRIES.includes(input.country) ? input.country : "BR";
  const exact = input.exact === true || input.exact === "true";
  const status = input.status === "all" ? "all" : "active";
  const effectiveTerm = term || kind;
  return {
    term: effectiveTerm,
    kind,
    country,
    exact,
    status,
    metaUrl: buildAdLibraryMetaUrl({ term: effectiveTerm, country, exact, status }),
    googleUrl: buildAdLibraryGoogleUrl({ country }),
    note: "A KAREN não lê os anúncios automaticamente — os resultados aparecem na Biblioteca. Anote o anunciante, a data de início e o link de destino de cada anúncio que interessar, e salve como Oportunidade."
  };
}
// Última busca montada nesta sessão (não persistida sozinha — o registro
// vai para state.adLibrarySearches ao buscar). Termo pré-preenchido para
// a tela de Oportunidades (só o nome; preço/comissão ficam "Não confirmado").
let adLibraryLastSearch = null;
let adLibraryPrefill = "";
function adLibraryRunSearch(input) {
  const links = buildAdLibraryLinks(input);
  if (!links.term) { toast("Informe um termo ou escolha um tipo de lançamento."); return null; }
  adLibraryLastSearch = { ...links, searchedAt: new Date().toISOString() };
  const record = { id: uid(), term: links.term, kind: links.kind, country: links.country, exact: links.exact, status: links.status, metaUrl: links.metaUrl, googleUrl: links.googleUrl, searchedAt: adLibraryLastSearch.searchedAt };
  state.adLibrarySearches.unshift(record);
  state.adLibrarySearches = state.adLibrarySearches.slice(0, 10);
  logActivity(`Biblioteca de Anúncios: busca por "${links.term}" (${links.country}).`);
  saveState();
  return adLibraryLastSearch;
}
function renderAdLibrary() {
  const last = adLibraryLastSearch;
  const history = (state.adLibrarySearches || []).slice(0, 10);
  const quick = AD_LIBRARY_QUICK.map((q) => `<button class="btn secondary" data-adlibrary-quick="${esc(q.term)}|${esc(q.country)}">${esc(q.term)} · ${esc(q.country)}</button>`).join("");
  return `
    <p class="eyebrow">BIBLIOTECA DE ANÚNCIOS</p><h1>Buscar lançamentos nos anúncios</h1>
    <p class="muted">A Biblioteca de Anúncios da Meta (Facebook e Instagram) é pública e sem login — a KAREN monta a busca e abre na Biblioteca. Lá aparecem o anunciante, a <b>data de início do anúncio</b>, o texto, a mídia e o <b>link de destino</b>. É de lá que saem o link e a data de lançamento — a KAREN não inventa nenhum dos dois.</p>
    <section class="notice"><div class="notice-icon">!</div><div><b>A KAREN não lê os anúncios automaticamente</b><p>Os resultados aparecem na Biblioteca, no navegador do celular. Anote o anunciante, a data de início e o link de destino de cada anúncio que interessar, e salve como Oportunidade. Preço, comissão e data sem comprovação ficam "Não confirmado".</p></div></section>
    <form class="panel" id="adLibraryForm" style="margin-top:18px">
      <h2>Montar busca na Biblioteca</h2>
      <label>Termo de busca<input name="term" placeholder="Ex.: webinar de emagrecimento" value="${last ? esc(last.term) : ""}"></label>
      <div class="form-grid">
        <label>País<select name="country">${optionList(AD_LIBRARY_COUNTRIES, last ? last.country : "BR")}</select></label>
        <label>Tipo de lançamento<select name="kind">${optionList(["", ...AD_LIBRARY_KINDS], last ? last.kind : "")}</select></label>
        <label>Status dos anúncios<select name="status">${optionList(["active", "all"], last ? last.status : "active")}</select></label>
      </div>
      <label class="check"><input type="checkbox" name="exact" ${last && last.exact ? "checked" : ""}> Busca exata (frase inteira, entre aspas)</label>
      <p class="muted small">Sem termo, a busca usa o tipo de lançamento escolhido. Status "active" mostra só anúncios ativos; "all" mostra também os encerrados.</p>
      <button class="btn">Montar links de busca</button>
    </form>
    ${last ? `<section class="panel" style="margin-top:18px">
      <p class="eyebrow">BUSCA PRONTA — ${esc(last.term)} · ${esc(last.country)}</p>
      <h3>Abrir na Biblioteca</h3>
      <p class="muted small">Montada às ${formatBRT(last.searchedAt)} · ${last.exact ? "frase exata" : "qualquer ordem"} · ${last.status === "all" ? "todos os anúncios" : "só ativos"}${last.kind ? ` · tipo: ${esc(last.kind)}` : ""}.</p>
      <div class="toolbar"><a class="btn" href="${esc(last.metaUrl)}" target="_blank" rel="noopener noreferrer">Abrir na Biblioteca da Meta</a><a class="btn secondary" href="${esc(last.googleUrl)}" target="_blank" rel="noopener noreferrer">Abrir no Google Ads Transparency</a></div>
      <label>URL da Biblioteca (copiável)<input readonly value="${esc(last.metaUrl)}" onclick="this.select()"></label>
      <p class="muted small">No Google Ads Transparency, busque o termo lá dentro — a URL dele não aceita palavra-chave. Anote de cada anúncio: anunciante, data de início e link de destino.</p>
      <div class="toolbar"><button class="btn secondary" data-adlibrary-to-opportunity="${esc(last.term)}">Salvar como oportunidade</button></div>
      <p class="muted small">Abre a tela de Oportunidades com o termo pré-preenchido no nome. Preço e comissão ficam "Não confirmado" até você verificar na página oficial.</p>
    </section>` : ""}
    <div class="section-head"><h2>Buscas rápidas</h2><span class="pill">BR e US</span></div>
    <section class="panel"><p class="muted small">Webinários, workshops, lives, masterclasses e desafios — no Brasil e nos Estados Unidos. Toque para montar e abrir a busca.</p><div class="toolbar">${quick}</div></section>
    <div class="section-head"><h2>Últimas buscas</h2><span class="pill">${history.length} registro(s)</span></div>
    <section class="grid">${history.length ? history.map((s) => `<article class="card record">
      <div class="record-head"><div><h3>${esc(s.term)}</h3><p class="muted small">${esc(s.country)} · ${s.exact ? "frase exata" : "qualquer ordem"} · ${s.status === "all" ? "todos" : "ativos"}${s.kind ? ` · ${esc(s.kind)}` : ""}</p></div></div>
      <p class="muted small">Busca feita em ${formatBRT(s.searchedAt)}.</p>
      <div class="actions"><a class="btn" href="${esc(s.metaUrl)}" target="_blank" rel="noopener noreferrer">Reabrir na Biblioteca</a><button class="btn secondary" data-adlibrary-to-opportunity="${esc(s.term)}">Salvar como oportunidade</button><button class="btn danger" data-delete="adLibrarySearches:${s.id}">Excluir</button></div>
    </article>`).join("") : empty("Nenhuma busca na Biblioteca ainda", "Monte uma busca acima ou use uma busca rápida.")}</section>`;
}

// ---------- Meta Ads Intelligence (v23) ----------
// Cruza os lançamentos das fontes públicas (Hunter) com a Biblioteca de
// Anúncios da Meta para validação manual. Limite honesto: a Meta Ads
// Library é pública sem login, mas NÃO devolve lista estruturada por
// fetch simples e não há API gratuita sem app aprovado — a KAREN NÃO lê
// os anúncios automaticamente e NÃO faz scraping: ela monta o link de
// busca da Biblioteca (v22) e a leitura acontece na própria Biblioteca.
// Fonte de dados: GET /api/meta-intelligence no backend (mesma base do
// Hunter); se indisponível/404, os resultados locais do Hunter são
// classificados localmente por tipo de evento. Nada é inventado: campo
// sem comprovação fica "Não confirmado"; sem autorização escrita, tudo
// nasce BLOQUEADO PARA ENVIO — AGUARDAR AUTORIZAÇÃO.
const META_EVENT_TYPES = ["Webinar", "Workshop", "Live", "Desafio", "Lançamento", "Curso", "Masterclass", "Summit", "Bootcamp"];
// Mesma ordem e mesmas palavras-chave do metaClassifyEventType do
// Worker, para a classificação local bater com a do backend (ex.:
// "Copywriting Workshop — 3-Day Challenge" é Workshop, não Desafio).
const META_EVENT_KEYWORDS = [
  { type: "Masterclass", patterns: ["masterclass"] },
  { type: "Summit", patterns: ["summit", "congresso"] },
  { type: "Bootcamp", patterns: ["bootcamp"] },
  { type: "Workshop", patterns: ["workshop"] },
  { type: "Webinar", patterns: ["webinar", "webinario"] },
  { type: "Live", patterns: ["live", "ao vivo"] },
  { type: "Desafio", patterns: ["challenge", "desafio"] },
  { type: "Curso", patterns: ["curso", "course", "treinamento", "training"] },
  { type: "Lançamento", patterns: ["lancamento", "launch"] }
];
// Rótulo de exibição do eventType que vem do backend (minúsculo:
// "webinar", "lançamento", ...) para o formato da tela ("Webinar").
const META_EVENT_TYPE_LABELS = { webinar: "Webinar", workshop: "Workshop", live: "Live", desafio: "Desafio", "lançamento": "Lançamento", curso: "Curso", masterclass: "Masterclass", summit: "Summit", bootcamp: "Bootcamp" };
function metaEventTypeLabel(value) {
  const raw = String(value || "").trim();
  if (META_EVENT_TYPES.includes(raw)) return raw;
  return META_EVENT_TYPE_LABELS[raw.toLowerCase()] || "Lançamento";
}
// Classificação local por palavras-chave no nome/categoria. A
// comparação é por palavra inteira (não substring) para não classificar
// "Delivery" como Live nem "Launch" dentro de outra palavra; frases
// ("ao vivo") são checadas com espaços. Todo resultado do Hunter é um
// lançamento, então o fallback é "Lançamento" (nunca "Não classificado"
// inventado como tipo de evento).
function classifyMetaEventType(item) {
  const raw = ` ${String(item?.name || "")} ${String(item?.category || "")} `.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const words = new Set(raw.split(/[^a-z0-9]+/).filter(Boolean));
  for (const entry of META_EVENT_KEYWORDS) {
    if (entry.patterns.some((p) => p.includes(" ") ? raw.includes(` ${p} `) : words.has(p))) return entry.type;
  }
  return "Lançamento";
}
const META_COUNTRY_NAMES = { "Estados Unidos": "US", "Reino Unido": "GB", "Canadá": "CA", "Austrália": "AU", "Alemanha": "DE", "Alemanha / DACH": "DE", "Brasil": "BR", "Espanha": "ES", "Japão": "JP" };
function metaCountryCode(country) {
  const raw = String(country || "").trim();
  if (AD_LIBRARY_COUNTRIES.includes(raw)) return raw;
  if (META_COUNTRY_NAMES[raw]) return META_COUNTRY_NAMES[raw];
  return "ALL"; // país não confirmado: busca sem restringir o país
}
function metaAdLibraryUrl(item) {
  // O backend já devolve o link montado (metaAdUrl); sem ele, a KAREN
  // monta localmente com a mesma regra da v22.
  if (item.adUrl) return item.adUrl;
  return buildAdLibraryMetaUrl({ term: item.name || "", country: metaCountryCode(item.country), exact: false, status: "active" });
}
// Normaliza um item do backend para o mesmo formato dos itens locais —
// campos ausentes viram "" / null e são exibidos como "Não confirmado".
// O backend (v23) devolve: name, producer, country, language,
// affiliatePlatform, network, metaAdUrl, destinationPage, affiliateUrl
// (podendo ser a string "Não confirmado"), price, commissionPct,
// launchDate, eventType em minúsculo, isFreeEvent, authorization,
// lastCheckedAt, sources, confidence ("alto"/"médio"/"baixo") e
// classification. "Não confirmado" nunca vira URL nem valor.
function normalizeMetaItem(raw) {
  const item = raw && typeof raw === "object" ? raw : {};
  const cleanUrl = (v) => { const s = String(v || "").trim(); return s && s !== "Não confirmado" ? s : ""; };
  const cleanText = (v) => { const s = String(v || "").trim(); return s && s !== "Não confirmado" ? s : ""; };
  return {
    id: item.id || hunterResultKey(item),
    hunterResultId: item.hunterResultId || item.id || hunterResultKey(item),
    name: cleanText(item.name),
    producer: cleanText(item.producer),
    country: cleanText(item.country),
    language: cleanText(item.language),
    platform: cleanText(item.affiliatePlatform) || cleanText(item.network),
    eventType: item.eventType ? metaEventTypeLabel(item.eventType) : classifyMetaEventType(item),
    isFreeEvent: item.isFreeEvent === true,
    launchDate: item.launchDate || "",
    price: item.price ?? null,
    commissionPct: item.commissionPct ?? null,
    epc: item.epc ?? null,
    authorization: item.authorization || "Não verificado",
    adUrl: cleanUrl(item.metaAdUrl),
    affiliateUrl: cleanUrl(item.affiliateUrl),
    productUrl: cleanUrl(item.destinationPage) || cleanUrl(item.productUrl),
    sourceUrl: cleanUrl(item.sourceUrl),
    sources: Array.isArray(item.sources) ? item.sources : (item.source ? [item.source] : []),
    confidence: item.confidence || "",
    lastChecked: item.lastCheckedAt || item.lastChecked || item.searchedAt || ""
  };
}
// CPA máximo = 70% da comissão confirmada por venda. Sem comissão
// confirmada, não há cálculo — frase exata, sem inventar número.
function metaItemCpaLabel(item) {
  if (hasEvidenceNumber(item.price) && hasEvidenceNumber(item.commissionPct)) {
    return money(Number(item.price) * Number(item.commissionPct) / 100 * 0.7);
  }
  return "Não calculado — comissão não confirmada";
}
// Grau de confiança derivado só das evidências presentes — nunca
// afirma certeza que não existe. Quando o backend informa confidence
// ("alto"/"médio"/"baixo", calculado de fontes + campos confirmados),
// ele é usado; senão, a mesma regra é aplicada localmente.
function metaItemConfidence(item) {
  const fromBackend = String(item.confidence || "").toLowerCase();
  if (fromBackend === "alto") return "Alto — várias fontes e preço, comissão, link e data confirmados";
  if (fromBackend === "médio" || fromBackend === "medio") return "Médio — parte dos dados confirmada na fonte";
  if (fromBackend === "baixo") return "Baixo — dados não confirmados; validar na Biblioteca e na página oficial";
  const authorized = item.authorization === "Autorização escrita confirmada";
  if (authorized && hasEvidenceNumber(item.price) && hasEvidenceNumber(item.commissionPct)) return "Alto — preço, comissão e autorização confirmados";
  if (hasEvidenceNumber(item.price) || hasEvidenceNumber(item.commissionPct) || item.affiliateUrl) return "Médio — parte dos dados confirmada na fonte";
  return "Baixo — dados não confirmados; validar na Biblioteca e na página oficial";
}
// Itens locais: resultados do Hunter (nunca DESCARTADO), classificados
// por tipo de evento com as mesmas palavras-chave.
function metaIntelligenceLocalItems() {
  const data = hunterEffectiveData();
  return data.results
    .filter((r) => r.classification !== "DESCARTADO")
    .map((r) => normalizeMetaItem({ ...r, platform: r.network || "", lastChecked: data.lastSearchAt || "" }));
}
let backendMeta = { status: "unknown", fetchedAt: null, items: [], error: null, httpStatus: null };
let backendMetaLoading = false;
let backendMetaLastAttemptAt = 0;
// Busca GET /api/meta-intelligence no Worker (mesma base de
// /api/google-ads/status). Só leitura, sem chave, timeout de 15 s.
// Falha (404/503/rede/timeout) NÃO quebra a tela: marca unavailable e
// a tela segue com os itens locais do Hunter. Re-renderiza a rota
// atual ao concluir. Limitada a 1 tentativa a cada 5 minutos
// (force=true ignora o limite — uso manual).
async function loadBackendMetaIntelligence(force = false) {
  const base = (state.settings.backendUrl || "").replace(/\/$/, "");
  if (!base) {
    backendMeta = { ...backendMeta, status: "unavailable", error: "URL do backend não configurada" };
    return backendMeta;
  }
  if (backendMetaLoading) return backendMeta;
  if (!force && Date.now() - backendMetaLastAttemptAt < BACKEND_HUNTER_CACHE_MS) return backendMeta;
  backendMetaLoading = true;
  backendMetaLastAttemptAt = Date.now();
  try {
    const response = await fetchWithTimeout(`${base}/api/meta-intelligence`, {}, 15000);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      backendMeta = { status: "unavailable", fetchedAt: new Date().toISOString(), items: [], error: data.error || `HTTP ${response.status}`, httpStatus: response.status };
    } else {
      // Resposta real do Worker (v23): { results, byEventType, metrics,
      // upcoming7d, cron, nextSearchAt, lastSearchAt, lastSearch,
      // generatedAt, source: "meta-intelligence" }. Aceita "items"
      // também, por tolerância a outra forma do payload.
      backendMeta = { status: "ok", fetchedAt: new Date().toISOString(), items: Array.isArray(data.results) ? data.results : (Array.isArray(data.items) ? data.items : []), metrics: data.metrics || null, error: null, httpStatus: 200 };
    }
  } catch (error) {
    backendMeta = { status: "unavailable", fetchedAt: new Date().toISOString(), items: [], error: fetchErrorMessage(error, "Não foi possível alcançar o backend"), httpStatus: null };
  } finally {
    backendMetaLoading = false;
  }
  if (["executive", "meta-intelligence"].includes(currentRoute())) render();
  return backendMeta;
}
function backendMetaWarning() {
  if (backendMeta.status !== "unavailable") return "";
  const s = backendMeta.httpStatus;
  if (s === 404) return "Backend ainda não tem a Meta Ads Intelligence (HTTP 404) — mostrando só os lançamentos locais do Hunter classificados por tipo de evento; nenhum dado foi inventado. O Worker ao vivo ainda não tem o endpoint /api/meta-intelligence (deploy pendente — outro agente cuida do Worker).";
  if (s === 503) return "Backend ainda não tem a Meta Ads Intelligence (HTTP 503) — mostrando só os lançamentos locais do Hunter; nenhum dado foi inventado.";
  if (s) return `Backend ainda não tem a Meta Ads Intelligence (HTTP ${s}) — mostrando só os lançamentos locais do Hunter; nenhum dado foi inventado.`;
  return "Não foi possível alcançar o backend (erro de rede ou tempo esgotado) — mostrando só os lançamentos locais do Hunter; nenhum dado foi inventado.";
}
// Dados efetivos: backend quando status ok (mesclado com os locais por
// nome+produtor, backend vence em conflito), senão só local.
function metaIntelligenceEffectiveData() {
  const local = metaIntelligenceLocalItems();
  if (backendMeta.status === "ok") {
    const backendItems = backendMeta.items.map(normalizeMetaItem);
    const key = (i) => `${String(i.name || "").toLowerCase()}|${String(i.producer || "").toLowerCase()}`;
    const seen = new Set();
    const out = [];
    for (const i of backendItems) { const k = key(i); if (!seen.has(k)) { seen.add(k); out.push(i); } }
    for (const i of local) { const k = key(i); if (!seen.has(k)) { seen.add(k); out.push(i); } }
    return { source: "backend", items: out, backendCount: backendItems.length, localExtraCount: out.length - backendItems.length };
  }
  return { source: "local", items: local, backendCount: 0, localExtraCount: local.length };
}
function metaIntelligenceIndicators(items) {
  const now = Date.now();
  const lastSearch = hunterEffectiveData().lastSearch;
  const producers = new Set(items.map((i) => String(i.producer || "").toLowerCase()).filter(Boolean));
  const byType = (t) => items.filter((i) => i.eventType === t).length;
  return {
    analyzed: items.length,
    newProducts: lastSearch ? Number(lastSearch.newCount) || 0 : 0,
    newProducers: producers.size,
    webinars: byType("Webinar"),
    workshops: byType("Workshop"),
    lives: byType("Live"),
    confirmedAffiliation: items.filter((i) => i.authorization === "Autorização escrita confirmada").length,
    awaitingConfirmation: items.filter((i) => i.authorization !== "Autorização escrita confirmada").length,
    upcoming7: items.filter((i) => i.launchDate && new Date(i.launchDate).getTime() >= now && new Date(i.launchDate).getTime() - now <= 7 * 864e5).length,
    campaignsPaused: state.campaigns.length
  };
}
// Filtros da tela — vivem só nesta sessão de tela.
let metaIntelFilters = { country: "", language: "", platform: "", date: "", eventType: "" };
function metaFilteredItems(items) {
  return items.filter((i) =>
    (!metaIntelFilters.country || i.country === metaIntelFilters.country) &&
    (!metaIntelFilters.language || i.language === metaIntelFilters.language) &&
    (!metaIntelFilters.platform || i.platform === metaIntelFilters.platform) &&
    (!metaIntelFilters.eventType || i.eventType === metaIntelFilters.eventType) &&
    (!metaIntelFilters.date || String(i.launchDate || "").startsWith(metaIntelFilters.date)));
}
function metaIntelligenceCard(item) {
  const authorized = item.authorization === "Autorização escrita confirmada";
  const adUrl = metaAdLibraryUrl(item);
  const destination = item.productUrl || item.affiliateUrl || "";
  const sources = (item.sources || []).filter(Boolean);
  return `<article class="card record">
    <div class="record-head"><div><h3>${esc(item.name || "Nome não confirmado")}</h3><p class="muted small">${esc(item.producer || "Produtor/anunciante não confirmado")} · ${esc(item.platform || "Plataforma não confirmada")} · ${esc(item.eventType)}${item.isFreeEvent ? " · Evento gratuito" : ""}</p></div><span class="badge ${authorized ? "" : "warn"}">${authorized ? "AUTORIZAÇÃO CONFIRMADA" : "BLOQUEADO PARA ENVIO — AGUARDAR AUTORIZAÇÃO"}</span></div>
    ${authorized ? "" : `<div class="notice"><div class="notice-icon">!</div><div><b>BLOQUEADO PARA ENVIO — AGUARDAR AUTORIZAÇÃO</b><p>Sem autorização escrita do produtor, esta oportunidade não pode virar campanha enviada. O rascunho pode ser gerado e revisado localmente, sempre pausado.</p></div></div>`}
    <div class="kv"><span>País</span><b>${esc(item.country || "Não confirmado")}</b></div>
    <div class="kv"><span>Idioma</span><b>${esc(item.language || "Não confirmado")}</b></div>
    <div class="kv"><span>Plataforma de afiliados</span><b>${esc(item.platform || "Não confirmada")}</b></div>
    <div class="kv"><span>Tipo de evento</span><b>${esc(item.eventType)}</b></div>
    <div class="kv"><span>Data do lançamento/evento</span><b>${item.launchDate ? formatBRT(item.launchDate) : "Não confirmada"}</b></div>
    <div class="kv"><span>Preço</span><b>${hasEvidenceNumber(item.price) ? money(item.price) : "Não confirmado"}</b></div>
    <div class="kv"><span>Comissão</span><b>${hasEvidenceNumber(item.commissionPct) ? `${esc(item.commissionPct)}% (${money(Number(item.price) * Number(item.commissionPct) / 100)}/venda)` : "Não confirmada"}</b></div>
    <div class="kv"><span>CPA máximo (70% da comissão)</span><b>${metaItemCpaLabel(item)}</b></div>
    ${item.epc != null ? `<div class="kv"><span>EPC líquido</span><b>${money(item.epc)}</b></div>` : ""}
    <div class="kv"><span>Autorização PPC</span><b>${esc(item.authorization)}</b></div>
    <div class="kv"><span>Última verificação</span><b>${item.lastChecked ? formatBRT(item.lastChecked) : "Não confirmada"}</b></div>
    <div class="kv"><span>Grau de confiança</span><b>${esc(metaItemConfidence(item))}</b></div>
    <p class="small">Anúncio na Meta: <a href="${esc(adUrl)}" target="_blank" rel="noopener noreferrer">Ver anúncio na Biblioteca</a> <span class="muted">(busca montada pela KAREN — a leitura do anúncio é feita na Biblioteca)</span></p>
    ${destination ? `<p class="small">Página de destino: <a href="${esc(destination)}" target="_blank" rel="noopener noreferrer">${esc(destination)}</a></p>` : `<p class="small muted">Página de destino: Não confirmada</p>`}
    ${item.affiliateUrl ? `<p class="small">Link oficial de afiliação: <a href="${esc(item.affiliateUrl)}" target="_blank" rel="noopener noreferrer">${esc(item.affiliateUrl)}</a></p>` : `<p class="small muted">Link oficial de afiliação: Não confirmado</p>`}
    ${item.sourceUrl ? `<p class="small">Fonte do lançamento: <a href="${esc(item.sourceUrl)}" target="_blank" rel="noopener noreferrer">${esc(item.sourceUrl)}</a></p>` : ""}
    <p class="muted small">Fontes: ${sources.length ? esc(sources.join(", ")) : "Não confirmada"} · Preço, comissão e data vêm da fonte do lançamento acima; o anúncio (anunciante, data de início e destino) deve ser conferido na Biblioteca da Meta. Nada aqui foi inventado.</p>
    <div class="actions"><a class="btn" href="${esc(adUrl)}" target="_blank" rel="noopener noreferrer">Ver anúncio na Biblioteca</a><button class="btn secondary" data-generate-campaign-meta="${esc(item.id)}">Gerar campanha (rascunho pausado)</button></div>
  </article>`;
}
function renderMetaIntelligence() {
  const data = metaIntelligenceEffectiveData();
  const items = data.items;
  const ind = metaIntelligenceIndicators(items);
  const backendOk = data.source === "backend";
  const warning = backendMetaWarning();
  const filtered = metaFilteredItems(items);
  const countries = [...new Set(items.map((i) => i.country).filter(Boolean))];
  const languages = [...new Set(items.map((i) => i.language).filter(Boolean))];
  const platforms = [...new Set(items.map((i) => i.platform).filter(Boolean))];
  const sourceLine = backendOk
    ? `Fonte: <b>Dados do backend (Meta Ads Intelligence)</b> — atualizado às ${backendMeta.fetchedAt ? formatBRT(backendMeta.fetchedAt) : "—"} · ${data.backendCount} item(ns) no backend${data.localExtraCount ? ` + ${data.localExtraCount} registro(s) só local(is)` : ""}.`
    : `Fonte: <b>Dados locais deste aparelho</b> — lançamentos do Hunter classificados por tipo de evento; o backend ainda não devolveu a Meta Ads Intelligence.`;
  return `
    <p class="eyebrow">META ADS INTELLIGENCE</p><h1>Anúncios, webinars e lançamentos</h1>
    <p class="muted">Lançamentos das fontes públicas cruzados com a Biblioteca de Anúncios da Meta para validação manual. A KAREN monta o link de busca da Biblioteca — a leitura do anúncio (anunciante, data de início, texto e destino) acontece na própria Biblioteca, no navegador do celular.</p>
    <section class="notice"><div class="notice-icon">!</div><div><b>Limite honesto — o que a KAREN lê e o que ela não lê</b><p><b>Consultáveis automaticamente:</b> Muncheye, SureFire Launch, CBSnooper (ClickBank) e Affiliate.wiki — fontes públicas, sem login.<br><b>Não consultáveis sem login:</b> WarriorPlus, ClickBank marketplace, Digistore24, JVZoo e OfferVault — exigem conta de afiliado ou não têm lista pública.<br><b>Meta Ads Library:</b> pública sem login, mas não devolve lista estruturada por fetch simples e não há API gratuita sem app aprovado — a KAREN monta os links da Biblioteca; a leitura dos anúncios é feita na Biblioteca. Sem comprovação, o campo fica "Não confirmado".</p></div></section>
    <p class="muted small">${sourceLine} Sem pesquisa, os contadores mostram 0 — nada é inventado.</p>
    ${warning ? `<div class="notice"><div class="notice-icon">!</div><div><b>Backend sem a Meta Ads Intelligence</b><p>${esc(warning)}</p></div></div>` : ""}
    ${backendMetaLoading ? `<p class="muted small">Consultando o backend…</p>` : ""}
    <div class="metrics">
      <article class="metric"><span>Anúncios/oportunidades analisadas</span><strong>${ind.analyzed}</strong><small>${backendOk ? "backend + local" : "só local"}</small></article>
      <article class="metric"><span>Novos produtos descobertos</span><strong>${ind.newProducts}</strong><small>Novos na última pesquisa do Hunter</small></article>
      <article class="metric"><span>Novos produtores</span><strong>${ind.newProducers}</strong><small>Produtores distintos nos resultados</small></article>
      <article class="metric"><span>Webinars encontrados</span><strong>${ind.webinars}</strong><small>Tipo de evento: webinar</small></article>
      <article class="metric"><span>Workshops</span><strong>${ind.workshops}</strong><small>Tipo de evento: workshop</small></article>
      <article class="metric"><span>Lives</span><strong>${ind.lives}</strong><small>Tipo de evento: live</small></article>
      <article class="metric"><span>Afiliação confirmada</span><strong>${ind.confirmedAffiliation}</strong><small>Autorização escrita confirmada</small></article>
      <article class="metric"><span>Aguardando confirmação</span><strong>${ind.awaitingConfirmation}</strong><small>Sem autorização escrita</small></article>
      <article class="metric"><span>Próximos 7 dias</span><strong>${ind.upcoming7}</strong><small>Lançamentos/eventos próximos</small></article>
      <article class="metric"><span>Campanhas preparadas e pausadas</span><strong>${ind.campaignsPaused}</strong><small>Todas pausadas — nenhuma enviada</small></article>
    </div>
    <form id="metaIntelFilterForm" class="panel" style="margin-top:14px"><h2>Filtros</h2><div class="form-grid">
      <label>País<select name="country"><option value="">Todos</option>${optionList(countries, metaIntelFilters.country)}</select></label>
      <label>Idioma<select name="language"><option value="">Todos</option>${optionList(languages, metaIntelFilters.language)}</select></label>
      <label>Plataforma<select name="platform"><option value="">Todas</option>${optionList(platforms, metaIntelFilters.platform)}</select></label>
      <label>Tipo de evento<select name="eventType"><option value="">Todos</option>${optionList(META_EVENT_TYPES, metaIntelFilters.eventType)}</select></label>
      <label>Data<input name="date" type="date" value="${esc(metaIntelFilters.date)}"></label>
    </div><div class="toolbar"><button class="btn secondary">Filtrar oportunidades</button>${(metaIntelFilters.country || metaIntelFilters.language || metaIntelFilters.platform || metaIntelFilters.date || metaIntelFilters.eventType) ? `<button class="btn secondary" type="button" id="metaIntelFilterClear">Limpar filtros</button>` : ""}</div></form>
    <div class="toolbar"><button class="btn secondary" id="metaIntelBackendRefreshButton">Atualizar dados do backend</button><button class="btn secondary" data-go="adlibrary">Abrir Biblioteca de Anúncios</button><button class="btn secondary" data-go="hunter">Abrir Global Hunter</button></div>
    <div class="section-head"><h2>Oportunidades</h2><span class="pill">${filtered.length} de ${items.length} registros</span></div>
    <section class="grid">${filtered.length ? filtered.map(metaIntelligenceCard).join("") : empty("Nenhuma oportunidade com estes filtros", "Limpe os filtros ou faça uma pesquisa no Global Hunter.")}</section>`;
}
// Seção compacta no Painel Executivo: os mesmos indicadores, com link
// para a tela dedicada. Deriva dos mesmos dados da tela (backend quando
// disponível, senão local) — nenhum número inventado.
function renderExecutiveMetaIntelligence() {
  const data = metaIntelligenceEffectiveData();
  const ind = metaIntelligenceIndicators(data.items);
  const warning = backendMetaWarning();
  return `<section class="panel" style="margin-top:18px">
    <p class="eyebrow">META ADS INTELLIGENCE</p>
    <h2>Anúncios, webinars e lançamentos</h2>
    <p class="muted small">${data.source === "backend" ? "Dados do backend (Meta Ads Intelligence)." : "Dados locais deste aparelho — lançamentos do Hunter classificados por tipo de evento."} A KAREN monta os links da Biblioteca da Meta; a leitura dos anúncios é feita na Biblioteca. Sem autorização escrita, tudo fica BLOQUEADO PARA ENVIO.</p>
    ${warning ? `<div class="notice"><div class="notice-icon">!</div><div><b>Backend sem a Meta Ads Intelligence</b><p>${esc(warning)}</p></div></div>` : ""}
    <div class="metrics">
      <article class="metric"><span>Anúncios/oportunidades analisadas</span><strong>${ind.analyzed}</strong><small>${data.source === "backend" ? "backend + local" : "só local"}</small></article>
      <article class="metric"><span>Novos produtos descobertos</span><strong>${ind.newProducts}</strong><small>Novos na última pesquisa</small></article>
      <article class="metric"><span>Novos produtores</span><strong>${ind.newProducers}</strong><small>Produtores distintos</small></article>
      <article class="metric"><span>Webinars</span><strong>${ind.webinars}</strong><small>Encontrados</small></article>
      <article class="metric"><span>Workshops</span><strong>${ind.workshops}</strong><small>Encontrados</small></article>
      <article class="metric"><span>Lives</span><strong>${ind.lives}</strong><small>Encontradas</small></article>
      <article class="metric"><span>Afiliação confirmada</span><strong>${ind.confirmedAffiliation}</strong><small>Autorização escrita</small></article>
      <article class="metric"><span>Aguardando confirmação</span><strong>${ind.awaitingConfirmation}</strong><small>Sem autorização escrita</small></article>
      <article class="metric"><span>Próximos 7 dias</span><strong>${ind.upcoming7}</strong><small>Lançamentos/eventos</small></article>
      <article class="metric"><span>Campanhas preparadas e pausadas</span><strong>${ind.campaignsPaused}</strong><small>Todas pausadas</small></article>
    </div>
    <div class="toolbar"><button class="btn" data-go="meta-intelligence">Abrir Meta Ads Intelligence</button><button class="btn secondary" data-go="adlibrary">Biblioteca de Anúncios</button></div>
  </section>`;
}
// Gera o rascunho pausado de uma oportunidade da Meta Intelligence,
// reaproveitando o gerador existente (15 títulos, 4 descrições,
// negativas, CPA máximo 70% da comissão confirmada). A oportunidade é
// salva primeiro em Oportunidades (AGUARDAR AUTORIZAÇÃO) se ainda não
// estiver lá; sem comissão confirmada, o CPA fica "Não calculado —
// comissão não confirmada" e a campanha nasce BLOQUEADA. Nada é
// enviado, ativado ou publicado.
function metaSaveAndGenerate(itemId) {
  const item = metaIntelligenceEffectiveData().items.find((i) => i.id === itemId);
  if (!item) { toast("Oportunidade não encontrada."); return; }
  let opp = state.opportunities.find((o) => o.hunterResultId === item.hunterResultId || (o.name === item.name && o.producer === (item.producer || "")));
  if (!opp) {
    opp = { id: uid(), createdAt: new Date().toISOString(), ...hunterResultToOpportunity({ ...item, network: item.platform, source: (item.sources || [])[0] || "", searchedAt: item.lastChecked }) };
    state.opportunities.unshift(opp);
    logActivity("Oportunidade da Meta Ads Intelligence salva (AGUARDAR AUTORIZAÇÃO).");
    saveState();
  }
  startCampaignWizard(opp.id);
}

function renderExecutiveHunter() {
  const data = hunterEffectiveData();
  const results = data.results;
  const searches = data.searches;
  const lastSearch = data.lastSearch;
  const backendOk = data.source === "backend";
  const todaySearches = hunterSearchesToday();
  const discoveredToday = todaySearches.reduce((acc, s) => acc + (Number(s.newCount) || 0), 0);
  const best = hunterBestOffers(5, results);
  const upcoming = hunterUpcoming(7, results);
  const blocked = executiveBlockedCount(results);
  const ready = executiveReadyCampaigns();
  const next = hunterNextSearch();
  const failedSources = lastSearch ? (lastSearch.sources || []).filter((s) => s.status === "failed") : [];
  const history = searches.slice(0, 5);
  const warning = backendHunterWarning();
  const sourceLine = backendOk
    ? `Fonte: <b>Dados do backend (pesquisa automática)</b> — atualizado às ${backendHunter.fetchedAt ? formatBRT(backendHunter.fetchedAt) : "—"} · ${data.backendCount} resultado(s) no backend${data.localExtraCount ? ` + ${data.localExtraCount} registro(s) só local(is)` : ""}.`
    : `Fonte: <b>Dados locais deste aparelho</b> — o backend ainda não devolveu os resultados da pesquisa automática.`;
  return `<section class="panel" style="margin-top:18px">
    <p class="eyebrow">PAINEL EXECUTIVO — HUNTER AUTOMÁTICO</p>
    <h2>Resumo da pesquisa de lançamentos</h2>
    <p class="muted small">${sourceLine} Sem pesquisa, os contadores mostram 0 — nada é inventado.</p>
    ${warning ? `<div class="notice"><div class="notice-icon">!</div><div><b>Backend sem os resultados da pesquisa automática</b><p>${esc(warning)}</p></div></div>` : ""}
    ${backendHunterLoading ? `<p class="muted small">Consultando o backend…</p>` : ""}
    <div class="metrics">
      <article class="metric"><span>Oportunidades descobertas hoje</span><strong>${discoveredToday}</strong><small>${todaySearches.length ? `${todaySearches.length} pesquisa(s) hoje` : "Nenhuma pesquisa feita hoje"}</small></article>
      <article class="metric"><span>Novas ofertas encontradas</span><strong>${lastSearch ? lastSearch.newCount : 0}</strong><small>${lastSearch ? `${lastSearch.total} encontrada(s) na última pesquisa` : "Nenhuma pesquisa feita ainda"}</small></article>
      <article class="metric"><span>Melhores ofertas (classe B)</span><strong>${best.length}</strong><small>Preço e comissão confirmados</small></article>
      <article class="metric"><span>Lançamentos próximos (7 dias)</span><strong>${upcoming.length}</strong><small>${upcoming.slice(0, 2).map((r) => esc(r.name)).join(" · ") || "Nenhum nos próximos 7 dias"}</small></article>
      <article class="metric"><span>Ofertas bloqueadas — sem autorização</span><strong>${blocked.total}</strong><small>${blocked.hunterBlocked} da pesquisa · ${blocked.oppBlocked} em Oportunidades</small></article>
      <article class="metric"><span>Campanhas prontas para aprovação</span><strong>${ready.length}</strong><small>${state.campaigns.length} pausada(s) no total — nenhuma pronta sem autorização escrita</small></article>
    </div>
    <div class="kv"><span>Última pesquisa</span><b>${lastSearch ? `${formatBRT(lastSearch.searchedAt)}${backendOk ? " (backend — pesquisa automática)" : " (neste aparelho)"}` : (backendOk ? "Nenhuma pesquisa automática persistida no backend ainda" : "Nenhuma pesquisa automática feita ainda neste aparelho")}</b></div>
    <div class="kv"><span>Próxima pesquisa</span><b>${next ? hunterNextSearchText() : "Próxima pesquisa automática: não calculada — cron 08:00 e 20:00 BRT."}</b></div>
    ${failedSources.length ? `<div class="notice"><div class="notice-icon">!</div><div><b>Fontes com falha na última pesquisa</b><p>${failedSources.map((s) => `${esc(s.name)} (${esc(s.reason || "erro")})`).join("; ")} — resultados dessas fontes não entraram; nenhum dado foi inventado.</p></div></div>` : ""}
    <h3>Melhores ofertas classificadas</h3>
    <p class="muted small">${backendOk ? "Dados do backend (pesquisa automática)." : "Dados locais deste aparelho."}</p>
    ${best.length ? best.map((r) => `<div class="kv"><span>${esc(r.name)}</span><b>${r.price != null ? money(r.price) : "Preço não confirmado"} · ${r.commissionPct != null ? `${esc(r.commissionPct)}%` : "comissão não confirmada"} · classe B</b></div>`).join("") : `<p class="muted small">Nenhuma oferta classe B encontrada ainda. Faça uma pesquisa no Global Hunter.</p>`}
    <h3>Lançamentos próximos</h3>
    <p class="muted small">${backendOk ? "Dados do backend (pesquisa automática)." : "Dados locais deste aparelho."}</p>
    ${upcoming.length ? upcoming.map((r) => `<div class="kv"><span>${esc(r.name)}</span><b>${formatBRT(r.launchDate)}</b></div>`).join("") : `<p class="muted small">Nenhum lançamento nos próximos 7 dias entre os resultados da pesquisa.</p>`}
    <h3>Ofertas bloqueadas por falta de autorização</h3>
    <p class="muted small">${blocked.total ? `${blocked.total} oferta(s) sem autorização escrita de tráfego pago (${blocked.hunterBlocked} da pesquisa + ${blocked.oppBlocked} em Oportunidades). Nenhuma pode virar campanha enviada — aguardar autorização escrita do produtor.` : "Nenhuma oferta registrada ainda."}</p>
    <h3>Campanhas prontas para aprovação</h3>
    <p class="muted small">${ready.length ? `${ready.length} campanha(s) pronta(s) para aprovação.` : `0 campanhas prontas — nenhuma oferta tem autorização escrita confirmada, então nenhum rascunho pode ser enviado. ${state.campaigns.length} campanha(s) pausada(s) aguardando autorização.`} Dados locais deste aparelho.</p>
    <h3>Histórico das pesquisas automáticas</h3>
    <p class="muted small">${backendOk ? "Histórico do backend (pesquisa automática)." : "Histórico local deste aparelho."}</p>
    ${history.length ? history.map((s) => `<div class="kv"><span>${formatBRT(s.searchedAt)}</span><b>${s.total} encontrada(s) · ${s.newCount} nova(s)${(s.sources || []).some((src) => src.status === "failed") ? ` · ${(s.sources || []).filter((src) => src.status === "failed").length} fonte(s) com falha` : ""}</b></div>`).join("") : `<p class="muted small">Nenhuma pesquisa automática feita ainda neste aparelho.</p>`}
    <div class="toolbar"><button class="btn" data-go="hunter">Abrir Global Hunter</button><button class="btn secondary" data-go="opportunities">Ver Oportunidades</button><button class="btn secondary" data-go="campaigns">Ver Campanhas pausadas</button></div>
  </section>`;
}

function renderExecutive() {
  const authorized = state.opportunities.filter((item) => item.authorization === "Autorização escrita confirmada").length;
  const pending = state.opportunities.length - authorized;
  const focus = state.opportunities.find((item) => item.isMainFocus);
  const totals = state.opportunities.reduce((acc, item) => { acc.invested += Number(item.invested) || 0; acc.revenue += Number(item.revenue) || 0; acc.sales += Number(item.sales) || 0; return acc; }, { invested: 0, revenue: 0, sales: 0 });
  const roi = totals.invested > 0 ? ((totals.revenue - totals.invested) / totals.invested) * 100 : null;
  return `
    <section class="welcome">
      <p class="eyebrow">CENTRAL DE OPERAÇÕES</p>
      <h1>Olá, Laercio<span>.</span></h1>
      <p class="muted">Sua operação internacional, em um só lugar. Os números abaixo vêm somente dos registros que você cadastrar neste aparelho.</p>
    </section>
    <section class="metrics" aria-label="Resumo local">
      <article class="metric"><span>Oportunidades</span><strong>${state.opportunities.length}</strong><small>${authorized} com autorização escrita</small></article>
      <article class="metric"><span>Campanhas</span><strong>${state.campaigns.length}</strong><small>Todas pausadas</small></article>
      <article class="metric"><span>Presells</span><strong>${state.presells.length}</strong><small>Registros locais</small></article>
      <article class="metric"><span>Foco principal</span><strong>${focus ? esc(focus.name) : "—"}</strong><small>${focus ? "Um lançamento por vez" : "Nenhum marcado"}</small></article>
      <article class="metric"><span>Retorno registrado</span><strong>${roi === null ? "—" : `${roi.toFixed(0)}%`}</strong><small>${money(totals.revenue, "BRL")} faturados · ${totals.sales} vendas · ${money(totals.invested, "BRL")} investidos</small></article>
    </section>
    <section class="notice"><div class="notice-icon">✓</div><div><b>Controle humano ativo</b><p>Campanhas permanecem pausadas. Este aplicativo não ativa anúncios, não gasta dinheiro e não altera sua conta Google Ads.</p></div></section>
    ${renderExecutiveHunter()}
    ${renderExecutiveMetaIntelligence()}
    <div class="section-head"><div><p class="eyebrow">ÁREAS DE TRABALHO</p><h2>Seu painel</h2></div><span class="pill">${pending} aguardando autorização</span></div>
    <section class="modules">
      ${moduleCard("hunter", "◎", "Global Hunter", "Pesquisa internacional")}
      ${moduleCard("meta-intelligence", "◈", "Meta Intelligence", "Anúncios e eventos")}
      ${moduleCard("opportunities", "◇", "Oportunidades", "Ofertas e comissões")}
      ${moduleCard("campaigns", "↗", "Campanhas", "Preparação pausada")}
      ${moduleCard("presell", "▤", "Presell", "Páginas e verificações")}
      ${moduleCard("reports", "▥", "Relatórios", "Histórico e exportação")}
      ${moduleCard("flook", "✦", "Flook", "Enviar tarefas e receber resultados")}
    </section>
    <section class="panel" style="margin-top:18px">
      <p class="eyebrow">CENTRAL ESTILO HUBIFY — PRODUTO, PÁGINA, CAMPANHA E MÉTRICA</p>
      <h3>Do produto à métrica, em um só fluxo</h3>
      <p class="muted small">Ficha do produto, central por produtor, gerador de presell e painel de métricas — tudo a partir dos seus registros reais. Nada é inventado e nada é publicado sozinho.</p>
      <div class="toolbar"><button class="btn secondary" data-go="opportunities">Ficha e central de produtos</button><button class="btn secondary" data-go="presell">Gerar presell</button><button class="btn secondary" data-go="reports">Ver métricas</button></div>
    </section>
    <section class="panel" style="margin-top:18px">
      <p class="eyebrow">INTEGRAÇÃO COM O FLOOK</p>
      <h3>Ponte KAREN ↔ Flook ativa</h3>
      <p class="muted small">Envie uma tarefa da KAREN para o Flook e importe o resultado de volta. A ponte usa compartilhamento seguro pelo aparelho; nenhum dado é enviado automaticamente e campanhas continuam pausadas.</p>
      <div class="toolbar"><button class="btn secondary" id="installButton" ${deferredInstallPrompt ? "" : "disabled"}>Instalar aplicativo</button><button class="btn" data-go="flook">Abrir integração Flook</button></div>
      <p class="muted small">Se o botão de instalação estiver desativado, abra o endereço HTTPS no Chrome Android e use o menu ⋮ &gt; Instalar app.</p>
    </section>${renderIntelligence()}`;
}
function moduleCard(route, icon, title, subtitle) {
  return `<button class="module" data-go="${route}"><span class="module-icon">${icon}</span><span><b>${title}</b><small>${subtitle}</small></span><span class="chevron">›</span></button>`;
}

function guardCampaignFlags(campaign, opportunity) {
  const flags = [];
  if (opportunity && opportunity.authorization !== "Autorização escrita confirmada") flags.push("sem autorização escrita");
  // Varre headlines, descriptions, notes e campos da oportunidade — não só c.ads.
  const texts = [campaign.ads, campaign.headlines, campaign.descriptions, campaign.notes, opportunity?.promise, opportunity?.name, opportunity?.notes].filter(Boolean).join("\n");
  if (/garant|milagre|renda f[áa]cil/i.test(texts)) flags.push("promessa arriscada");
  // "100%" isolado não é alerta (ex.: "100% pausado"); só junto a promessa de resultado.
  if (/100%[^.\n]{0,80}(lucro|renda|ganho|retorno|garant|certeza|sucesso|dinheiro)/i.test(texts) || /(lucro|renda|ganho|retorno|garant|certeza|sucesso)[^.\n]{0,80}100%/i.test(texts)) flags.push("promessa arriscada");
  if (!campaign.destination) flags.push("sem destino");
  return [...new Set(flags)];
}

function renderIntelligence(){
 const soon=state.producerEvents.filter(i=>{const d=new Date(i.eventDate);return d>=new Date()&&d-new Date()<=7*864e5});
 const totals=state.opportunities.reduce((acc,item)=>{acc.invested+=Number(item.invested)||0;acc.revenue+=Number(item.revenue)||0;return acc;},{invested:0,revenue:0});
 const countries={};state.opportunities.forEach(i=>countries[i.market]=(countries[i.market]||0)+1);
 const risks=state.campaigns.map(c=>{const o=state.opportunities.find(i=>i.id===c.opportunityId);return {name:c.name,flags:guardCampaignFlags(c,o)}});
 return `<section class="panel" style="margin-top:18px"><p class="eyebrow">KAREN INTELLIGENCE</p><h2>Central integrada</h2><p class="muted small">Global Hunter, Ofertas, Flook, WordPress, Campanhas e Relatórios usando os registros reais deste aparelho. Banco centralizado e backup/exportação JSON estão em Relatórios.</p>
 <div class="metrics"><article class="metric"><span>Alertas 7 dias</span><strong>${soon.length}</strong><small>Eventos próximos</small></article><article class="metric"><span>Ofertas</span><strong>${state.opportunities.length}</strong><small>${Object.entries(countries).map(([k,v])=>`${esc(k)}: ${v}`).join(" · ")||"Sem país"}</small></article><article class="metric"><span>Campanhas</span><strong>${state.campaigns.length}</strong><small>Todas pausadas</small></article></div>
 <form id="calculatorForm" class="grid"><h3>Calculadora financeira</h3><div class="form-grid"><label>Comissão comprovada (USD)<input name="commission" type="number" step="0.01" min="0" required></label><label>Conversão estimada (%)<input name="conversion" type="number" step="0.01" min="0" required></label><label>Orçamento teste (USD)<input name="budget" type="number" step="0.01" min="0"></label><label>Margem desejada (%)<input name="margin" type="number" step="0.01" min="0" value="30"></label></div><button class="btn secondary">Calcular CPC/CPA máximo</button><p id="calculatorResult" class="muted small"></p></form>
 <form id="linkGuardForm" class="grid"><h3>Link Guard</h3><label>URL para verificar<input name="url" type="url" placeholder="https://" required></label><button class="btn secondary">Verificar HTTPS e disponibilidade</button><p id="linkGuardResult" class="muted small"></p></form>
 <h3>Google Ads Guard</h3>${risks.length?risks.map(r=>`<div class="kv"><span>${esc(r.name)}</span><b>${r.flags.length?esc(r.flags.join(", ")):"Sem alerta básico"}</b></div>`).join(""):`<p class="muted small">Nenhuma campanha para analisar.</p>`}
 <h3>Central de alertas</h3><p class="muted small">${soon.length?soon.map(i=>esc(i.eventTitle||i.producer)).join(" · "):"Nenhum evento próximo registrado."}</p>
 <h3>Executive Reports</h3><div class="kv"><span>Investimento registrado — Local (manual)</span><b>${money(totals.invested, "BRL")}</b></div><div class="kv"><span>Receita/lucro — Local (manual)</span><b>${money(totals.revenue, "BRL")}</b></div><div class="kv"><span>Google Ads (tempo real)</span><b>Não conectado</b></div><div class="kv"><span>Auditoria</span><b>${state.activity.length} registros locais</b></div></section>`;
}

function renderHunterAutoSearch() {
  const data = hunterEffectiveData();
  const results = data.results;
  const backendOk = data.source === "backend";
  const warning = backendHunterWarning();
  const filtered = hunterFilteredResults(results);
  const now = Date.now();
  const upcoming = results.filter((r) => r.launchDate && new Date(r.launchDate).getTime() >= now && new Date(r.launchDate).getTime() - now <= 7 * 864e5).sort((a, b) => new Date(a.launchDate) - new Date(b.launchDate));
  const best = results.filter((r) => r.classification === "B");
  const lastSearch = data.lastSearch;
  const nextSearch = hunterNextSearch();
  const lastSources = lastSearch ? (lastSearch.sources || []) : [];
  const countries = [...new Set(results.map((r) => r.country).filter(Boolean))];
  const languages = [...new Set(results.map((r) => r.language).filter(Boolean))];
  const categories = [...new Set(results.map((r) => r.category).filter(Boolean))];
  const cards = filtered.map((r) => {
    const key = r.id || hunterResultKey(r);
    const saved = hunterAlreadySaved(r);
    const sale = (r.price != null && r.commissionPct != null) ? (r.price * r.commissionPct / 100) : null;
    return `<article class="card record">
      <div class="record-head"><div><h3>${esc(r.name)}</h3><p class="muted small">${esc(r.producer || "Produtor não informado")} · ${esc(r.network || "Rede não informada")} · ${esc((r.sources || [r.source]).filter(Boolean).join(", "))}</p></div><span class="badge ${r.classification === "DESCARTADO" ? "danger" : r.classification === "C" ? "warn" : ""}">${esc(r.classification)}</span></div>
      <div class="kv"><span>Lançamento</span><b>${r.launchDate ? new Date(r.launchDate).toLocaleString("pt-BR") : "Data não confirmada"}</b></div>
      <div class="kv"><span>Preço</span><b>${r.price != null ? money(r.price) : "Não confirmado"}</b></div>
      <div class="kv"><span>Comissão</span><b>${r.commissionPct != null ? `${esc(r.commissionPct)}%${sale != null ? ` (${money(sale)}/venda)` : ""}` : "Não confirmada"}</b></div>
      ${r.epc != null ? `<div class="kv"><span>EPC líquido</span><b>${money(r.epc)}</b></div>` : ""}
      ${r.gravity != null ? `<div class="kv"><span>Gravidade (ClickBank)</span><b>${esc(r.gravity)}</b></div>` : ""}
      ${r.avgSale != null ? `<div class="kv"><span>Valor médio por venda</span><b>${money(r.avgSale)}</b></div>` : ""}
      <div class="kv"><span>Categoria</span><b>${esc(r.category || "—")}</b></div>
      <div class="kv"><span>País / idioma</span><b>${esc(r.country || "Não confirmado")} · ${esc(r.language || "Não confirmado")}</b></div>
      <p class="muted small">Autorização de tráfego pago: <b>Não verificado</b> — aguardar autorização escrita. ${r.launchDateRaw ? `Fonte informa: ${esc(r.launchDateRaw)}.` : ""}</p>
      ${r.sourceUrl ? `<p class="small">Fonte: <a href="${esc(r.sourceUrl)}" target="_blank" rel="noopener noreferrer">${esc(r.sourceUrl)}</a></p>` : ""}
      ${r.affiliateUrl ? `<p class="small">Página de afiliados: <a href="${esc(r.affiliateUrl)}" target="_blank" rel="noopener noreferrer">${esc(r.affiliateUrl)}</a></p>` : ""}
      ${r.productUrl && r.productUrl !== r.sourceUrl ? `<p class="small">Página do produto: <a href="${esc(r.productUrl)}" target="_blank" rel="noopener noreferrer">${esc(r.productUrl)}</a></p>` : ""}
      <div class="actions">${saved ? `<span class="badge">Já salva em Oportunidades</span><button class="btn secondary" data-generate-campaign-hunter="${esc(key)}">Gerar campanha completa (rascunho)</button>` : `<button class="btn secondary" data-save-hunter-result="${esc(key)}">Salvar como oportunidade</button><button class="btn secondary" data-generate-campaign-hunter="${esc(key)}">Salvar e gerar campanha (rascunho)</button>`}</div>
    </article>`;
  }).join("");
  const history = data.searches.map((s) => `
    <article class="card record">
      <div class="record-head"><div><h3>Pesquisa de ${formatBRT(s.searchedAt)}</h3><p class="muted small">${s.total} encontrada(s) · ${s.newCount} nova(s)</p></div></div>
      ${(s.sources || []).map((src) => `<div class="kv"><span>${esc(src.name)}</span><b>${src.status === "ok" ? `${src.count} resultado(s)` : src.status === "failed" ? `Falhou — ${esc(src.reason || "erro")}` : `Não consultada — ${esc(src.reason || "")}`}</b></div>`).join("")}
    </article>`).join("");
  return `<section class="panel" style="margin-top:18px">
    <p class="eyebrow">PESQUISA AUTOMÁTICA</p>
    <h2>Pesquisar lançamentos agora</h2>
    <p class="muted small">Busca nas fontes públicas — Muncheye, SureFire Launch, CBSnooper (ClickBank) e Affiliate.wiki — sem login e sem burlar nada. WarriorPlus, ClickBank e Digistore24 exigem conta e <b>não são consultados</b>; JVZoo e OfferVault não têm lista pública. Comissão e autorização de PPC só entram quando comprovadas na fonte; o resto fica como <b>NÃO CONFIRMADO</b>. Nenhuma campanha é criada.</p>
    <p class="muted small">${backendOk ? `Fonte: <b>Dados do backend (pesquisa automática)</b> — atualizado às ${backendHunter.fetchedAt ? formatBRT(backendHunter.fetchedAt) : "—"} · ${data.backendCount} resultado(s) no backend${data.localExtraCount ? ` + ${data.localExtraCount} registro(s) só local(is)` : ""}.` : "Fonte: <b>Dados locais deste aparelho</b> — o backend ainda não devolveu os resultados da pesquisa automática."}</p>
    ${warning ? `<div class="notice"><div class="notice-icon">!</div><div><b>Backend sem os resultados da pesquisa automática</b><p>${esc(warning)}</p></div></div>` : ""}
    ${backendHunterLoading ? `<p class="muted small">Consultando o backend…</p>` : ""}
    <div class="toolbar">
      <button class="btn" id="hunterSearchButton" style="flex:1;min-width:220px;padding:14px" ${hunterSearching ? "disabled" : ""}>${hunterSearching ? "PESQUISANDO…" : "PESQUISAR LANÇAMENTOS AGORA"}</button>
      <button class="btn secondary" id="hunterRefreshButton" ${hunterSearching ? "disabled" : ""}>Atualizar pesquisa</button>
      <button class="btn secondary" id="hunterBackendRefreshButton" ${hunterSearching ? "disabled" : ""}>Atualizar dados do backend</button>
    </div>
    <p id="hunterSearchStatus" class="muted small">${hunterSearching ? "Pesquisando… consultando Muncheye, SureFire Launch, CBSnooper e Affiliate.wiki. Pode levar até 1 minuto." : esc(hunterSearchMessage || (lastSearch ? `Última pesquisa: ${formatBRT(lastSearch.searchedAt)} — ${lastSearch.total} resultado(s).` : "Nenhuma pesquisa automática feita ainda neste aparelho."))}</p>
    ${hunterSearching ? `<div class="hunter-progress" role="progressbar" aria-label="Pesquisando lançamentos"><i></i></div>` : ""}
    <div class="kv"><span>Última pesquisa</span><b>${lastSearch ? `${formatBRT(lastSearch.searchedAt)}${backendOk ? " (backend — pesquisa automática)" : " (neste aparelho)"}` : "Nenhuma pesquisa feita ainda"}</b></div>
    <div class="kv"><span>Próxima pesquisa</span><b>${nextSearch ? hunterNextSearchText() : "Próxima pesquisa automática: não calculada — cron 08:00 e 20:00 BRT."}</b></div>
    ${lastSources.length ? `<h3>Fontes da última pesquisa</h3>${lastSources.map((src) => `<div class="kv"><span>${esc(src.name)}</span><b>${src.status === "ok" ? `${src.count} resultado(s)` : src.status === "failed" ? `Falhou — ${esc(src.reason || "erro")}` : `Não consultada — ${esc(src.reason || "")}`}</b></div>`).join("")}` : ""}
    ${results.length ? `
    <div class="metrics">
      <article class="metric"><span>Oportunidades encontradas</span><strong>${results.length}</strong><small>${lastSearch ? `${lastSearch.newCount} nova(s) na última pesquisa` : ""}</small></article>
      <article class="metric"><span>Próximos eventos (7 dias)</span><strong>${upcoming.length}</strong><small>${upcoming.slice(0, 2).map((r) => esc(r.name)).join(" · ") || "Nenhum nos próximos 7 dias"}</small></article>
      <article class="metric"><span>Melhores (classe B)</span><strong>${best.length}</strong><small>Preço e comissão confirmados</small></article>
    </div>
    <form id="hunterFilterForm" class="grid" style="margin-top:14px"><h3>Filtros</h3><div class="form-grid">
      <label>País<select name="country"><option value="">Todos</option>${optionList(countries, hunterFilters.country)}</select></label>
      <label>Idioma<select name="language"><option value="">Todos</option>${optionList(languages, hunterFilters.language)}</select></label>
      <label>Categoria<select name="category"><option value="">Todas</option>${optionList(categories, hunterFilters.category)}</select></label>
      <label>Data<input name="date" type="date" value="${esc(hunterFilters.date)}"></label>
    </div><div class="toolbar"><button class="btn secondary">Filtrar resultados</button>${(hunterFilters.country || hunterFilters.language || hunterFilters.category || hunterFilters.date) ? `<button class="btn secondary" type="button" id="hunterFilterClear">Limpar filtros</button>` : ""}</div></form>
    <div class="section-head"><h3>Resultados da pesquisa</h3><span class="pill">${filtered.length} de ${results.length} registros</span></div>
    <div class="toolbar"><button class="btn" id="hunterSaveAllButton">Salvar todas as válidas em Oportunidades</button></div>
    <section class="grid">${cards || empty("Nenhum resultado com estes filtros", "Limpe os filtros para ver todos os resultados da pesquisa.")}</section>` : ""}
    ${history ? `<div class="section-head"><h3>Histórico de pesquisas</h3><span class="pill">${data.searches.length} pesquisa(s)${backendOk ? " · backend" : " · local"}</span></div><section class="grid">${history}</section>` : ""}
  </section>`;
}

function renderHunter() {
  const items = state.hunts.map((item) => `
    <article class="card record">
      <div class="record-head"><div><h3>${esc(item.title)}</h3><p class="muted small">${esc(item.market)} · ${esc(item.source)}</p></div><span class="badge">${esc(item.status)}</span></div>
      <p class="small"><b>Palavras-chave:</b> ${esc(item.keywords || "Não informadas")}</p>
      <p class="muted small">${esc(item.notes || "Sem observações.")}</p>
      <div class="actions"><button class="btn secondary" data-convert-hunt="${item.id}">Criar oportunidade</button><button class="btn danger" data-delete="hunts:${item.id}">Excluir</button></div>
    </article>`).join("");
  return `
    <p class="eyebrow">GLOBAL HUNTER</p><h1>Pesquisa internacional</h1>
    <p class="muted">Use a pesquisa automática abaixo para buscar lançamentos nas fontes públicas, ou organize alvos manualmente por mercado prioritário.</p>
    ${renderHunterAutoSearch()}
    <form class="panel" id="huntForm" style="margin-top:18px">
      <h2>Nova investigação</h2>
      <label>Título ou nicho<input name="title" required placeholder="Ex.: software de vídeo para pequenos negócios"></label>
      <div class="form-grid">
        <label>Mercado<select name="market">${optionList(markets)}</select></label>
        <label>Fonte<select name="source">${optionList(["JVZoo", "WarriorPlus", "ClickBank", "Digistore24", "Muncheye", "OfferVault", "Affiliate.Wiki", "Página oficial", "Outra"])}</select></label>
      </div>
      <label>Palavras-chave comerciais<input name="keywords" placeholder="Separe por vírgulas"></label>
      <label>Status<select name="status">${optionList(["A investigar", "Em análise", "Aguardando autorização", "Descartada", "Promovida a oportunidade"])}</select></label>
      <label>Observações e evidências<textarea name="notes" placeholder="Registre somente informações verificadas e suas fontes."></textarea></label>
      <button class="btn">Salvar investigação</button>
    </form>
    <div class="section-head"><h2>Investigações</h2><span class="pill">${state.hunts.length} registros</span></div>
    <section class="grid">${items || empty("Nenhuma investigação cadastrada", "Cadastre o primeiro alvo de pesquisa acima.")}</section>${renderProducerRadar()}`;
}

const producerEventCategories=["Workshop","Webinar","Masterclass","Live YouTube","Live Instagram","Curso/treinamento ao vivo","Lançamento de livro","Summit/congresso online","Evento gratuito","Evento pago","Lançamento de produto digital"];
let producerEventFilters={country:"",language:"",category:"",date:""};
// Busca simples nas listas de Oportunidades e Campanhas (texto livre, sem
// diferenciar maiúsculas/minúsculas). O filtro vive só nesta sessão de tela.
let opportunityFilter = "";
let campaignFilter = "";
// ---------- Global Hunter — pesquisa automática ----------
// O botão "PESQUISAR LANÇAMENTOS AGORA" chama GET /api/hunter/search no
// backend (Worker), que consulta só fontes públicas sem login: Muncheye
// (Atom), SureFire Launch, CBSnooper e Affiliate.wiki. WarriorPlus,
// ClickBank e Digistore24 exigem conta e NÃO são consultados; JVZoo,
// OfferVault e OTO Ledger não têm lista pública verificada. Nada é
// inventado: sem comprovação na fonte, o campo fica "Não confirmado".
// A classificação da pesquisa (B/C/DESCARTADO, nunca A) é calculada no
// backend: B = venda estimada (preço × comissão) ≥ US$ 8 ou gravidade ≥ 50
// com EPC ≥ 0,50; C = demais com nome confirmado; DESCARTADO = conteúdo
// adulto/cassino/apostas. Autorização de tráfego pago nunca é confirmada
// pela pesquisa — sempre "Não verificado" (AGUARDAR AUTORIZAÇÃO).
let hunterFilters = { country: "", language: "", category: "", date: "" };
let hunterSearching = false;
let hunterSearchMessage = "";
function hunterResultKey(r) {
  const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const n = norm(r.name), p = norm(r.producer);
  return p ? `${n}|${p}` : `${n}|${norm(r.network)}`;
}
function hunterResultToOpportunity(r) {
  const network = ["ClickBank", "JVZoo", "WarriorPlus", "Digistore24"].includes(r.network) ? r.network : "Outra";
  const when = r.searchedAt ? new Date(r.searchedAt).toLocaleString("pt-BR") : "—";
  return {
    hunterResultId: r.id || hunterResultKey(r),
    name: r.name, producer: r.producer || "", network, market: "Estados Unidos",
    price: r.price ?? "", commission: r.commissionPct ?? "", epc: r.epc ?? "",
    authorization: "Não verificado", evidenceUrl: r.sourceUrl || "", affiliateUrl: r.affiliateUrl || "",
    notes: `Pesquisa automática em ${when} — fonte(s): ${(r.sources || [r.source]).filter(Boolean).join(", ")}. País não confirmado na página oficial; mercado inferido da rede/horário (EST). Classificação da pesquisa: ${r.classification}. Autorização de tráfego pago NÃO verificada — aguardar autorização escrita.`
  };
}
function hunterAlreadySaved(r) {
  return state.opportunities.some((o) => o.hunterResultId === (r.id || hunterResultKey(r)) || (o.name === r.name && o.producer === (r.producer || "")));
}
function hunterFindResult(resultId) {
  // Busca nos resultados efetivos (backend mesclado com local), não só
  // nos locais — um resultado que só existe no backend também pode ser
  // salvo como oportunidade ou virar rascunho de campanha pausada.
  return hunterEffectiveData().results.find((item) => (item.id || hunterResultKey(item)) === resultId);
}
function hunterFilteredResults(results) {
  const list = results || hunterEffectiveData().results;
  return list.filter((r) =>
    (!hunterFilters.country || r.country === hunterFilters.country) &&
    (!hunterFilters.language || r.language === hunterFilters.language) &&
    (!hunterFilters.category || String(r.category || "").includes(hunterFilters.category)) &&
    (!hunterFilters.date || String(r.launchDate || "").startsWith(hunterFilters.date)));
}
async function runHunterSearch() {
  if (hunterSearching) return;
  hunterSearching = true;
  render(); // mostra o indicador de andamento e desabilita os botões
  const btn = document.getElementById("hunterSearchButton");
  if (btn) btn.disabled = true;
  const refreshBtn = document.getElementById("hunterRefreshButton");
  if (refreshBtn) refreshBtn.disabled = true;
  const statusEl = document.getElementById("hunterSearchStatus");
  if (statusEl) statusEl.textContent = "Pesquisando… consultando Muncheye, SureFire Launch, CBSnooper e Affiliate.wiki. Pode levar até 1 minuto.";
  try {
    const response = await fetchWithTimeout(`${state.settings.backendUrl}/api/hunter/search`, {}, 60000);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      hunterSearchMessage = response.status === 404
        ? "Pesquisa automática ainda não disponível no backend — nenhum dado inventado (endpoint /api/hunter/search não encontrado; publique o Worker atualizado)."
        : `A pesquisa falhou (status ${response.status}). Nenhum resultado foi inventado; os resultados anteriores foram mantidos.`;
    } else {
      const prevKeys = new Set((state.hunterResults || []).map(hunterResultKey));
      const oppKeys = new Set(state.opportunities.map((o) => o.hunterResultId).filter(Boolean));
      const results = Array.isArray(data.results) ? data.results : [];
      const newCount = results.filter((r) => !prevKeys.has(hunterResultKey(r)) && !oppKeys.has(r.id)).length;
      state.hunterResults = results;
      state.hunterSearches.unshift({ id: uid(), searchedAt: data.searchedAt || new Date().toISOString(), total: results.length, newCount, sources: Array.isArray(data.sources) ? data.sources : [] });
      state.hunterSearches = state.hunterSearches.slice(0, 20);
      const failed = (data.sources || []).filter((s) => s.status === "failed");
      const notConsulted = (data.sources || []).filter((s) => s.status === "not_consulted");
      hunterSearchMessage = `Pesquisa concluída: ${results.length} oportunidade(s) encontrada(s), ${newCount} nova(s).` +
        (failed.length ? ` Fontes com falha (não consultadas): ${failed.map((s) => `${s.name} (${s.reason || "erro"})`).join("; ")}.` : "") +
        (notConsulted.length ? ` Não consultadas (exigem login ou sem lista pública): ${notConsulted.map((s) => s.name).join(", ")}.` : "");
      logActivity(`Pesquisa automática do Global Hunter: ${results.length} resultados, ${newCount} novos.`);
      saveState(hunterSearchMessage);
    }
  } catch (error) {
    hunterSearchMessage = fetchErrorMessage(error, "Não foi possível alcançar o backend de pesquisa. Verifique a conexão e a URL do backend em Relatórios.");
  } finally {
    hunterSearching = false;
    render();
  }
}
function hunterSaveResult(resultId) {
  const r = hunterFindResult(resultId);
  if (!r) { toast("Resultado não encontrado."); return; }
  if (r.classification === "DESCARTADO") { toast("Resultado descartado pela pesquisa; não foi salvo como oportunidade."); return; }
  if (hunterAlreadySaved(r)) { toast("Esta oportunidade já está salva."); go("opportunities"); return; }
  addRecord("opportunities", hunterResultToOpportunity(r), "Resultado da pesquisa automática salvo como oportunidade (AGUARDAR AUTORIZAÇÃO).");
  go("opportunities");
}
function hunterSaveAllValid() {
  const valid = hunterEffectiveData().results.filter((r) => r.classification !== "DESCARTADO" && !hunterAlreadySaved(r));
  if (!valid.length) { toast("Nenhum resultado válido novo para salvar."); return; }
  valid.forEach((r) => {
    state.opportunities.unshift({ id: uid(), createdAt: new Date().toISOString(), ...hunterResultToOpportunity(r) });
  });
  logActivity(`Pesquisa automática: ${valid.length} oportunidade(s) válida(s) salva(s).`);
  saveState(`${valid.length} oportunidade(s) salva(s) da pesquisa automática. Todas aguardando autorização.`);
  go("opportunities");
}
function matchesFilterText(text, query) {
  const q = String(query || "").trim().toLowerCase();
  return !q || String(text || "").toLowerCase().includes(q);
}
function producerEventKey(item){return [item.producer,item.company,item.eventTitle,item.eventDate,item.officialUrl].map(v=>String(v||"").trim().toLowerCase()).join("|")}
function producerEventClass(item){if(item.classification)return item.classification; if(item.eventTitle&&item.eventDate&&item.officialUrl&&item.affiliatePossibility==="Confirmada")return "A"; if(item.eventTitle&&item.officialUrl)return "B"; return "C"}
function renderProducerRadar(){
 const now=new Date(); const soon=state.producerEvents.filter(i=>{const d=new Date(i.eventDate);return d>=now&&d-now<=7*864e5}).sort((a,b)=>new Date(a.eventDate)-new Date(b.eventDate));
 const filtered=state.producerEvents.filter(i=>(!producerEventFilters.country||i.country===producerEventFilters.country)&&(!producerEventFilters.language||i.language===producerEventFilters.language)&&(!producerEventFilters.category||i.category===producerEventFilters.category)&&(!producerEventFilters.date||String(i.eventDate||"").startsWith(producerEventFilters.date))).sort((a,b)=>new Date(a.eventDate||"2999")-new Date(b.eventDate||"2999"));
 const countries=[...new Set(state.producerEvents.map(i=>i.country).filter(Boolean))]; const languages=[...new Set(state.producerEvents.map(i=>i.language).filter(Boolean))];
 const cards=filtered.map(i=>`<article class="card record"><div class="record-head"><div><h3>${esc(i.eventTitle||i.producer)}</h3><p class="muted small">${esc(i.producer)}${i.company?` · ${esc(i.company)}`:""} · ${esc(i.country||"País não informado")} · ${esc(i.language||"Idioma não informado")}</p></div><span class="badge">${producerEventClass(i)}</span></div>
 <div class="kv"><span>Categoria</span><b>${esc(i.category||"—")}</b></div><div class="kv"><span>Data/hora</span><b>${i.eventDate?new Date(i.eventDate).toLocaleString("pt-BR"):"Não confirmada"} ${esc(i.timezone||"")}</b></div>${i.publishedDate?`<div class="kv"><span>Publicado no WordPress</span><b>${new Date(i.publishedDate).toLocaleDateString("pt-BR")}</b></div>`:""}<div class="kv"><span>Comissão comprovada</span><b>${esc(i.commission||"Não comprovada")}</b></div><div class="kv"><span>Tráfego pago</span><b>${esc(i.paidTrafficRules||"Não verificado")}</b></div><div class="kv"><span>Afiliado</span><b>${esc(i.affiliatePossibility||"Não verificado")} · ${esc(i.approvalStatus||"Não solicitado")}</b></div>
 ${i.officialUrl?`<p class="small">Evento oficial: <a href="${esc(i.officialUrl)}" target="_blank" rel="noopener noreferrer">${esc(i.officialUrl)}</a></p>`:""}${i.registrationUrl?`<p class="small">Inscrição: <a href="${esc(i.registrationUrl)}" target="_blank" rel="noopener noreferrer">${esc(i.registrationUrl)}</a></p>`:""}${i.affiliateUrl?`<p class="small">Afiliados: <a href="${esc(i.affiliateUrl)}" target="_blank" rel="noopener noreferrer">${esc(i.affiliateUrl)}</a></p>`:""}
 <p class="muted small">${esc(i.notes||"Sem observações.")}</p><div class="actions"><button class="btn danger" data-delete="producerEvents:${i.id}">Excluir</button></div></article>`).join("");
 return `<section class="panel" style="margin-top:18px"><p class="eyebrow">RADAR DE PRODUTORES & EVENTOS INTERNACIONAIS</p><h2>Workshops, webinars e lançamentos</h2><p class="muted small">Fontes: YouTube, Instagram, páginas oficiais, plataformas próprias, JVZoo, WarriorPlus, ClickBank, Digistore24 e sites de eventos. Inscrição em evento não significa aprovação como afiliado. Nenhuma campanha é criada automaticamente.</p>
 <div class="metrics"><article class="metric"><span>Produtores/eventos</span><strong>${state.producerEvents.length}</strong><small>Sem duplicar cadastros</small></article><article class="metric"><span>Próximos 7 dias</span><strong>${soon.length}</strong><small>Alertas locais</small></article><article class="metric"><span>Classe A</span><strong>${state.producerEvents.filter(i=>producerEventClass(i)==="A").length}</strong><small>Confirmados</small></article></div>
 ${soon.length?`<div class="notice"><div class="notice-icon">!</div><div><b>Eventos próximos</b><p>${soon.map(i=>esc(i.eventTitle||i.producer)).join(" · ")}</p></div></div>`:""}
 <form id="wordpressImportForm" class="grid" style="margin-top:14px"><h3>WordPress ↔ Global Hunter</h3><p class="muted small">Informe a URL pública do seu WordPress. A KAREN lê posts/páginas públicos pela API REST, identifica workshops, webinars, lançamentos e sinais de afiliados, e importa sem duplicar. Senhas não são pedidas nem salvas.</p><label>URL do WordPress<input name="wordpressUrl" type="url" placeholder="https://seusite.com" value="${esc(state.settings.wordpressUrl||"")}"></label><button class="btn secondary">Importar do WordPress</button><p id="wordpressResult" class="muted small"></p></form>
 <form id="producerEventForm" class="grid" style="margin-top:14px"><h3>Novo produtor/evento verificado</h3>
 <div class="form-grid"><label>Produtor<input name="producer" required></label><label>Empresa<input name="company"></label><label>País<input name="country"></label><label>Idioma<input name="language"></label></div>
 <label>Produto/tema do evento<input name="eventTitle" required></label>
 <div class="form-grid"><label>Categoria<select name="category">${optionList(producerEventCategories)}</select></label><label>Fonte<select name="source">${optionList(["YouTube","Instagram","Página oficial","Plataforma própria","JVZoo","WarriorPlus","ClickBank","Digistore24","Site de eventos","Outra"])}</select></label><label>Data e hora<input name="eventDate" type="datetime-local"></label><label>Fuso horário<input name="timezone" placeholder="Ex.: America/New_York"></label></div>
 <label>Link oficial do evento<input name="officialUrl" type="url" placeholder="https://"></label><label>Link de inscrição<input name="registrationUrl" type="url" placeholder="https://"></label><label>Página de afiliados<input name="affiliateUrl" type="url" placeholder="https://"></label>
 <div class="form-grid"><label>Comissão comprovada<input name="commission" placeholder="Somente se comprovada"></label><label>Classificação<select name="classification">${optionList(["A","B","C","DESCARTADO"], "C")}</select></label><label>Divulgação como afiliado<select name="affiliatePossibility">${optionList(["Não verificado","Confirmada","Não disponível","Aguardando autorização"])}</select></label><label>Situação da aprovação<select name="approvalStatus">${optionList(["Não solicitado","Solicitado","Aprovado","Recusado","Não aplicável"])}</select></label></div>
 <label>Regras de tráfego pago<textarea name="paidTrafficRules" placeholder="Search/PPC, marca, direct linking, presell e países — somente com evidência."></textarea></label>
 <label>Histórico/observações<textarea name="notes" placeholder="Evidências e histórico do produtor."></textarea></label><button class="btn">Salvar no Radar</button></form>
 <form id="producerEventFilter" class="grid" style="margin-top:14px"><h3>Calendário e filtros</h3><div class="form-grid"><label>País<select name="country"><option value="">Todos</option>${optionList(countries,producerEventFilters.country)}</select></label><label>Idioma<select name="language"><option value="">Todos</option>${optionList(languages,producerEventFilters.language)}</select></label><label>Categoria<select name="category"><option value="">Todas</option>${optionList(producerEventCategories,producerEventFilters.category)}</select></label><label>Data<input name="date" type="date" value="${esc(producerEventFilters.date)}"></label></div><button class="btn secondary">Filtrar calendário</button></form>
 <div class="section-head"><h3>Calendário internacional</h3><span class="pill">${filtered.length} registros</span></div><section class="grid">${cards||empty("Nenhum produtor/evento cadastrado","Cadastre somente informações verificadas; nenhum dado foi inventado.")}</section></section>`;
}

function renderOpportunities() {
  const filtered = [...state.opportunities]
    .filter((item) => matchesFilterText([item.name, item.network, item.market, item.producer].join(" "), opportunityFilter))
    .sort((a, b) => scoreOpportunity(b) - scoreOpportunity(a));
  const items = filtered
    .map((item) => {
      const score = scoreOpportunity(item);
      const commissionValue = hasEvidenceNumber(item.price) && hasEvidenceNumber(item.commission) ? Number(item.price) * Number(item.commission) / 100 : "";
      const invested = Number(item.invested) || 0;
      const revenue = Number(item.revenue) || 0;
      const roi = invested > 0 ? ((revenue - invested) / invested) * 100 : null;
      return `<article class="card record">
        <div class="record-head"><div><h3>${esc(item.name)}</h3><p class="muted small">${esc(item.network)} · ${esc(item.market)}</p></div><div class="score">${score}</div></div>
        <div class="progress"><i style="width:${score}%"></i></div>
        <div class="meta"><span class="badge ${item.authorization === "Autorização escrita confirmada" ? "" : "warn"}">${classification(score, item.authorization)}</span><span class="badge">${esc(item.authorization)}</span>${item.isMainFocus ? `<span class="badge">★ FOCO PRINCIPAL</span>` : ""}</div>
        <div>
          <div class="kv"><span>Preço</span><b>${money(item.price)}</b></div>
          <div class="kv"><span>Comissão</span><b>${item.commission ? `${esc(item.commission)}% (${money(commissionValue)})` : "—"}</b></div>
          <div class="kv"><span>EPC informado</span><b>${money(item.epc)}</b></div>
        </div>
        <div>
          <div class="kv"><span>Garimpagem</span><b>${esc(item.discoveryMethod || "—")}</b></div>
          <div class="kv"><span>Contato com produtor</span><b>${esc(item.contactStatus || "Não contatado")}${item.contactDate ? ` · ${esc(item.contactDate)}` : ""}</b></div>
          ${item.producerEmail ? `<div class="kv"><span>E-mail do produtor</span><b>${esc(item.producerEmail)}</b></div>` : ""}
          <div class="kv"><span>Investido</span><b>${money(item.invested, "BRL")}</b></div>
          <div class="kv"><span>Faturado</span><b>${money(item.revenue, "BRL")}</b></div>
          <div class="kv"><span>Vendas</span><b>${item.sales ? esc(item.sales) : "—"}</b></div>
          <div class="kv"><span>Retorno (ROI)</span><b>${roi === null ? "—" : `${roi.toFixed(0)}%`}</b></div>
        </div>
        ${item.priceAlert ? `<div class="notice"><div class="notice-icon">!</div><div><b>Alerta de preço/desconto</b><p>${esc(item.priceAlert)}</p></div></div>` : ""}
        ${item.producer ? `<div class="kv"><span>Produtor</span><b>${esc(item.producer)}</b></div>` : ""}
        ${item.angle ? `<div class="kv"><span>Ângulo</span><b>${esc(item.angle)}</b></div>` : ""}
        ${item.audience ? `<div class="kv"><span>Público-alvo</span><b>${esc(item.audience)}</b></div>` : ""}
        ${item.pain ? `<p class="small"><b>Dor:</b> ${esc(item.pain)}</p>` : ""}
        ${item.promise ? `<p class="small"><b>Promessa:</b> ${esc(item.promise)}</p>` : ""}
        ${item.evidence ? `<p class="small"><b>Prova:</b> ${esc(item.evidence)}</p>` : ""}
        ${item.strategySteps ? `<p class="small"><b>Estratégia passo a passo:</b><br>${item.strategySteps.split(/\n/).map((step) => step.trim()).filter(Boolean).map((step, index) => `${index + 1}. ${esc(step)}`).join("<br>")}</p>` : ""}
        ${item.evidenceUrl ? `<p class="small">Evidência: <a href="${esc(item.evidenceUrl)}" target="_blank" rel="noopener noreferrer">${esc(item.evidenceUrl)}</a></p>` : ""}
        ${item.affiliateUrl ? `<p class="small">Link cadastrado: <a href="${esc(item.affiliateUrl)}" target="_blank" rel="noopener noreferrer">${esc(item.affiliateUrl)}</a></p>` : ""}
        <p class="muted small">${esc(item.notes || "Sem observações.")}</p>
        <div class="actions"><button class="btn" data-generate-campaign="${item.id}">Gerar campanha completa (rascunho)</button><button class="btn secondary" data-create-campaign="${item.id}">Preparar campanha pausada</button><button class="btn secondary" data-generate-presell="${item.id}">Gerar presell (rascunho)</button><button class="btn danger" data-delete="opportunities:${item.id}">Excluir</button></div>
      </article>`;
    }).join("");
  return `
    <p class="eyebrow">OPORTUNIDADES</p><h1>Ofertas de afiliados</h1>
    <p class="muted">Cadastre somente dados verificados. A pontuação mede completude das evidências e autorização; ela não promete vendas.</p>
    <form class="panel" id="opportunityForm" style="margin-top:18px">
      <h2>Nova oportunidade</h2>
      <label>Nome da oferta<input name="name" required value="${esc(adLibraryPrefill)}"></label>
      <div class="form-grid">
        <label>Rede<select name="network">${optionList(["ClickBank", "JVZoo", "WarriorPlus", "Digistore24", "Outra"])}</select></label>
        <label>Mercado<select name="market">${optionList(markets)}</select></label>
        <label>Preço (USD)<input name="price" type="number" min="0" step="0.01" inputmode="decimal"></label>
        <label>Comissão (%)<input name="commission" type="number" min="0" max="100" step="0.01" inputmode="decimal"></label>
        <label>EPC verificado (USD)<input name="epc" type="number" min="0" step="0.01" inputmode="decimal"></label>
        <label>Tráfego pago<select name="authorization">${optionList(["Não verificado", "Autorização solicitada", "Autorização escrita confirmada", "Não permitido"])}</select></label>
      </div>
      <label>URL da evidência<input name="evidenceUrl" type="url" placeholder="https://"></label>
      <label>Link de afiliado ou página de cadastro<input name="affiliateUrl" type="url" placeholder="https://"></label>
      <div class="form-grid">
        <label>Como garimpou<select name="discoveryMethod">${optionList(["Biblioteca de anúncios", "JVZoo", "Muncheye", "ClickBank", "WarriorPlus", "YouTube", "Instagram", "Indicação", "Outra"])}</select></label>
        <label>Contato com o produtor<select name="contactStatus">${optionList(["Não contatado", "E-mail enviado", "Respondido", "Aprovado", "Recusado", "Sem resposta há 30+ dias"])}</select></label>
        <label>E-mail do produtor<input name="producerEmail" type="email" placeholder="contato@produtor.com"></label>
        <label>Data do contato<input name="contactDate" type="date"></label>
      </div>
      <h3 style="margin-top:6px">Ficha do produto</h3>
      <p class="muted small">Preencha só com o que você verificou na página oficial do produto. Campos vazios ficam em branco — nada é inventado.</p>
      <div class="form-grid">
        <label>Produtor<input name="producer" placeholder="Ex.: Aleksei Viktorov"></label>
        <label>Ângulo da oferta<input name="angle" placeholder="Ex.: preparação para chamadas com clientes"></label>
      </div>
      <label>Público-alvo<input name="audience" placeholder="Ex.: freelancers que vendem por chamada"></label>
      <label>Dor principal<textarea name="pain" placeholder="Qual problema o produto resolve, nas palavras da página oficial?"></textarea></label>
      <label>Promessa do produto<textarea name="promise" placeholder="O que o produto promete, nas palavras da página oficial?"></textarea></label>
      <label>Prova / evidência<textarea name="evidence" placeholder="Depoimentos, números ou garantias mostrados na página oficial."></textarea></label>
      <label>Estratégia passo a passo<textarea name="strategySteps" placeholder="Um passo por linha. Ex.: pedir aprovação na JVZoo, montar presell, subir campanha pausada"></textarea></label>
      <label class="check"><input type="checkbox" name="isMainFocus"> Lançamento principal — foco único, um por vez</label>
      <div class="form-grid">
        <label>Investido (R$)<input name="invested" type="number" min="0" step="0.01" inputmode="decimal" placeholder="Ex.: 950"></label>
        <label>Faturado (R$)<input name="revenue" type="number" min="0" step="0.01" inputmode="decimal" placeholder="Ex.: 19400"></label>
        <label>Vendas<input name="sales" type="number" min="0" step="1" inputmode="numeric" placeholder="Ex.: 100"></label>
      </div>
      <label>Alerta de preço/desconto<input name="priceAlert" placeholder="Ex.: Black Friday 50% OFF até 20/12 — revisar descrições"></label>
      <label>Observações<textarea name="notes" placeholder="Regras de marca, direct linking, presell, países e riscos.">${adLibraryPrefill ? `Encontrado na Biblioteca de Anúncios (Meta) — termo: ${esc(adLibraryPrefill)}. Preço/comissão: Não confirmado.` : ""}</textarea></label>
      <button class="btn">Salvar oportunidade</button>
    </form>
    <form id="opportunityFilterForm" class="toolbar" style="margin-top:12px"><input name="q" type="search" placeholder="Buscar por nome, rede, mercado ou produtor" value="${esc(opportunityFilter)}" aria-label="Buscar oportunidades" style="flex:1;min-width:180px"><button class="btn secondary">Buscar</button>${opportunityFilter ? `<button class="btn secondary" type="button" id="opportunityFilterClear">Limpar</button>` : ""}</form>
    <div class="section-head"><h2>Ofertas cadastradas</h2><span class="pill">${filtered.length} de ${state.opportunities.length} registros</span></div>
    <section class="grid">${items || empty("Nenhuma oferta cadastrada", "Nenhum dado fictício foi inserido. Cadastre uma oferta verificada acima.")}</section>${renderProducerHub(filtered)}`;
}

function groupByProducer(items) {
  const groups = {};
  items.forEach((item) => {
    const key = (item.producer || "").trim() || "Produtor não informado";
    (groups[key] = groups[key] || []).push(item);
  });
  return groups;
}
function renderProducerHub(items = state.opportunities) {
  if (!items.length) return "";
  const groups = groupByProducer(items);
  const cards = Object.entries(groups).sort((a, b) => b[1].length - a[1].length).map(([producer, items]) => `
    <article class="card"><h3>${esc(producer)}</h3><p class="muted small">${items.length} produto(s) registrado(s) — só dados já cadastrados nesta KAREN.</p>
    ${items.map((item) => `<div class="kv"><span>${esc(item.name)}</span><b>${esc(item.market)} · ${money(item.price)} · ${esc(item.authorization)}</b></div>`).join("")}
    <p class="muted small">Outros produtos do mesmo produtor aparecem aqui quando você cadastra a oferta com o mesmo nome de produtor.</p></article>`).join("");
  return `<div class="section-head"><h2>Central de produtos por produtor</h2><span class="pill">${Object.keys(groups).length} produtor(es)</span></div><section class="grid">${cards}</section>`;
}

// ---------- Gerador de campanhas — fluxo passo a passo ----------
// O assistente vive só na sessão de tela (não é persistido): o rascunho
// só vira registro ao clicar em "Salvar campanha pausada" no passo 8.
// Regenerar para a mesma oportunidade atualiza o mesmo rascunho.
let campaignWizard = null;
const WIZARD_STEPS = ["Selecionar oferta", "Analisar", "Palavras-chave", "Títulos", "Descrições", "Orçamento", "Prévia do anúncio", "Preparar campanha pausada"];
function startCampaignWizard(opportunityId) {
  const opportunity = state.opportunities.find((item) => item.id === opportunityId);
  if (!opportunity) { toast("Oportunidade não encontrada."); return; }
  campaignWizard = { opportunityId, step: 2, draft: generateCampaignDraft(opportunity), dailyBudget: "" };
  go("campaigns");
}
function wizardOpportunity() {
  return campaignWizard ? state.opportunities.find((item) => item.id === campaignWizard.opportunityId) : null;
}
function renderCampaignWizard() {
  if (!campaignWizard) return "";
  const opportunity = wizardOpportunity();
  if (!opportunity) { campaignWizard = null; return ""; }
  const draft = campaignWizard.draft;
  const step = campaignWizard.step;
  const nav = (label, target, primary) => `<button class="btn ${primary ? "" : "secondary"}" type="button" data-wizard-goto="${target}">${label}</button>`;
  const stepNav = `<div class="toolbar">${step > 1 ? nav("← Voltar", step - 1) : ""}${step < 8 ? nav("Avançar →", step + 1, true) : ""}<button class="btn danger" type="button" data-wizard-cancel>Cancelar</button></div>`;
  const stepsBar = WIZARD_STEPS.map((label, i) => `<span class="badge ${i + 1 === step ? "" : "warn"}" style="${i + 1 === step ? "" : "opacity:.6"}">${i + 1}. ${esc(label)}</span>`).join(" ");
  let body = "";
  if (step === 1) {
    body = `<label>Oferta<select id="wizardOfferSelect">${state.opportunities.map((item) => `<option value="${item.id}" ${item.id === opportunity.id ? "selected" : ""}>${esc(item.name)} — ${esc(item.market)}</option>`).join("")}</select></label><p class="muted small">Trocar a oferta gera um novo rascunho a partir dos dados dela.</p>`;
  } else if (step === 2) {
    const calc = draft.calculator;
    body = `
      ${draft.blockedForSending ? `<div class="notice"><div class="notice-icon">!</div><div><b>${esc(draft.blockReason)}</b><p>O rascunho pode ser gerado e revisado localmente, mas o envio ao Google Ads fica bloqueado até a autorização escrita do produtor.</p></div></div>` : `<div class="notice"><div class="notice-icon">✓</div><div><b>Autorização escrita confirmada</b><p>Esta oferta pode seguir para validação no backend após sua aprovação local.</p></div></div>`}
      <div class="kv"><span>Oferta</span><b>${esc(opportunity.name)}</b></div>
      <div class="kv"><span>Produtor</span><b>${esc(opportunity.producer || "Não confirmado")}</b></div>
      <div class="kv"><span>Preço</span><b>${hasEvidenceNumber(opportunity.price) ? money(opportunity.price) : "Não confirmado"}</b></div>
      <div class="kv"><span>Comissão</span><b>${hasEvidenceNumber(opportunity.commission) ? `${esc(opportunity.commission)}%` : "Não confirmada"}</b></div>
      <div class="kv"><span>Comissão por venda</span><b>${calc.commissionPerSaleLabel}</b></div>
      <div class="kv"><span>EPC verificado</span><b>${hasEvidenceNumber(opportunity.epc) ? money(opportunity.epc) : "Não confirmado"}</b></div>
      <div class="kv"><span>Autorização de tráfego pago</span><b>${esc(draft.authorization)}</b></div>
      <div class="kv"><span>Destino (URL final)</span><b>${draft.destination ? esc(draft.destination) : "Não confirmado"}</b></div>
      ${draft.destinationWarning ? `<p class="muted small">${esc(draft.destinationWarning)}</p>` : ""}
      <div class="kv"><span>Ângulo / público</span><b>${esc(opportunity.angle || "Não confirmado")} · ${esc(opportunity.audience || "Não confirmado")}</b></div>
      <p class="muted small">Campos "Não confirmado" ficam em branco no rascunho — nada é inventado.</p>`;
  } else if (step === 3) {
    body = draft.keywordGroups.map((group) => `
      <h3>${esc(group.name)}</h3>
      <p class="muted small">${esc(group.rationale)}</p>
      ${group.keywords.length ? group.keywords.map((k) => `<div class="kv"><span>${esc(k.match)}</span><b>${esc(k.text)}</b></div>`).join("") : `<p class="muted small">Nenhuma palavra-chave neste grupo.</p>`}
    `).join("");
  } else if (step === 4) {
    body = `<p class="muted small">15 títulos, todos com até 30 caracteres, sem promessas proibidas e sem brand bidding de terceiros.</p>` +
      draft.headlines.map((h, i) => `<div class="kv"><span>Título ${i + 1}</span><b>${esc(h)} (${h.length}/30)</b></div>`).join("");
  } else if (step === 5) {
    body = `<p class="muted small">4 descrições, todas com até 90 caracteres.</p>` +
      draft.descriptions.map((d, i) => `<div class="kv"><span>Descrição ${i + 1}</span><b>${esc(d)} (${d.length}/90)</b></div>`).join("");
  } else if (step === 6) {
    const calc = draft.calculator;
    body = `
      <label>Orçamento de teste (USD/dia)<input name="wizardBudget" type="number" min="0" step="0.01" inputmode="decimal" value="${esc(campaignWizard.dailyBudget || calc.dailyBudget)}"></label>
      <p class="muted small">Teto de teste: US$ ${calc.budgetCap}/dia. Valores acima são barrados antes de salvar.</p>
      ${calc.budgetBlocked ? `<div class="notice"><div class="notice-icon">!</div><div><b>Orçamento acima do teto</b><p>O valor pedido foi limitado a US$ ${calc.budgetCap}/dia.</p></div></div>` : ""}
      <div class="kv"><span>Comissão por venda</span><b>${calc.commissionPerSaleLabel}</b></div>
      <div class="kv"><span>CPA máximo (70% da comissão)</span><b>${calc.maxCpaLabel}</b></div>
      <div class="kv"><span>Ponto de equilíbrio</span><b>${calc.breakEvenSalesPerPrice != null ? `${calc.breakEvenSalesPerPrice.toFixed(2)} vendas para cobrir o preço de uma venda` : "Não confirmado"}</b></div>
      <div class="kv"><span>Vendas p/ cobrir 1 dia de teste</span><b>${calc.salesToCoverTestDay != null ? calc.salesToCoverTestDay.toFixed(2) : "Não confirmado"}</b></div>
      <h3>CPC máximo por cenário de conversão</h3>
      ${calc.cpcScenarios.map((s) => `<div class="kv"><span>Conversão ${s.conversionRatePct}%</span><b>${s.maxCpc != null ? money(s.maxCpc) : "Não confirmado"}</b></div>`).join("")}
      <p class="muted small">${esc(calc.projectionLabel)} — a conversão real não é conhecida; os cenários acima são hipóteses declaradas, não dados.</p>`;
  } else if (step === 7) {
    const displayUrl = draft.destination ? draft.destination.replace(/^https?:\/\//, "").replace(/\/$/, "") : "URL a definir";
    body = `
      <p class="muted small">Prévia de como o anúncio responsivo pode aparecer na busca — textos gerados no passo 4 e 5.</p>
      <article class="card" style="border:1px solid var(--hatch-widget-border, #ccc);padding:14px">
        <p class="small" style="margin:0 0 4px"><b>Anúncio</b> · ${esc(displayUrl)}</p>
        <h3 style="margin:0 0 6px">${esc(draft.headlines.slice(0, 3).join(" | "))}</h3>
        <p class="muted small" style="margin:0">${esc(draft.descriptions[0] || "")}</p>
        ${draft.descriptions[1] ? `<p class="muted small" style="margin:4px 0 0">${esc(draft.descriptions[1])}</p>` : ""}
      </article>
      <div class="kv"><span>URL final</span><b>${draft.destination ? esc(draft.destination) : "Não definida"}</b></div>
      ${draft.destinationWarning ? `<p class="muted small">${esc(draft.destinationWarning)}</p>` : ""}
      <p class="muted small">Sugestão de presell: ${draft.presellSuggestion ? "rascunho de presell pode ser gerado em Presell a partir desta oportunidade (nada publicado)." : "—"}</p>`;
  } else {
    body = `
      ${draft.blockedForSending ? `<div class="notice"><div class="notice-icon">!</div><div><b>${esc(draft.blockReason)}</b><p>Salvar o rascunho é permitido; o envio ao Google Ads continua bloqueado e só acontece pelos botões "Validar no backend" e "Enviar pausada ao Google Ads", após sua aprovação local.</p></div></div>` : ""}
      <div class="kv"><span>Nome</span><b>${esc(draft.name)}</b></div>
      <div class="kv"><span>Status</span><b>PAUSADA (sempre)</b></div>
      <div class="kv"><span>Rede</span><b>Somente Search — Display e parceiros desligados</b></div>
      <div class="kv"><span>Orçamento</span><b>US$ ${draft.dailyBudget}/dia (teto US$ ${draft.budgetCap}/dia)</b></div>
      <div class="kv"><span>Destino</span><b>${draft.destination ? esc(draft.destination) : "Não definido"}</b></div>
      <div class="kv"><span>Palavras-chave</span><b>${draft.keywords.length} (${draft.keywordGroups.map((g) => g.id).join(", ")})</b></div>
      <div class="kv"><span>Negativas</span><b>${draft.negatives.length} termos</b></div>
      <div class="kv"><span>Anúncio</span><b>${draft.headlines.length} títulos · ${draft.descriptions.length} descrições</b></div>
      <div class="kv"><span>Calculadora</span><b>Comissão/venda ${draft.calculator.commissionPerSaleLabel} · CPA máx. ${draft.calculator.maxCpaLabel} · ${esc(draft.calculator.projectionLabel)}</b></div>
      <div class="toolbar"><button class="btn" type="button" data-wizard-save>Salvar campanha pausada</button></div>
      <p class="muted small">Salvar aqui não envia nada ao Google Ads. O envio continua só pelos botões da campanha salva, com confirmação e aprovação local.</p>`;
  }
  return `<section class="panel" style="margin-top:18px">
    <p class="eyebrow">GERADOR DE CAMPANHA COMPLETA — RASCUNHO</p>
    <h2>Passo ${step} de 8: ${esc(WIZARD_STEPS[step - 1])}</h2>
    <p class="muted small">${stepsBar}</p>
    ${body}
    ${stepNav}
  </section>`;
}
function saveWizardCampaign() {
  if (!campaignWizard?.draft) return;
  const opportunity = wizardOpportunity();
  if (!opportunity) { toast("Oportunidade não encontrada."); return; }
  const budgetInput = document.querySelector('input[name="wizardBudget"]');
  const requested = budgetInput ? Number(budgetInput.value) : campaignWizard.dailyBudget;
  if (Number.isFinite(requested) && requested > testBudgetCap()) {
    toast(`Orçamento acima do teto de teste (US$ ${testBudgetCap()}/dia). Ajuste antes de salvar.`);
    return;
  }
  const draft = generateCampaignDraft(opportunity, { dailyBudget: Number.isFinite(requested) && requested > 0 ? requested : campaignWizard.dailyBudget });
  const record = campaignDraftToRecord(draft);
  const errors = validateCampaignLocal(record);
  // Destino vazio é permitido no rascunho (aviso), mas não no envio: a
  // validação de envio exige HTTPS. Aqui só barramos o que quebra o rascunho.
  const blocking = errors.filter((e) => !e.startsWith("destino precisa ser uma URL HTTPS") && !e.startsWith("orçamento precisa ser maior que zero"));
  if (blocking.length) { toast(`Revise o rascunho: ${blocking.join("; ")}.`); return; }
  const existing = state.campaigns.find((c) => c.opportunityId === draft.opportunityId && c.generatedBy === "campaign-generator");
  if (existing) {
    Object.assign(existing, record, { id: existing.id, createdAt: existing.createdAt, status: "PAUSADA", humanApproved: false });
    logActivity("Rascunho de campanha atualizado pelo gerador (sem duplicar).");
    saveState("Rascunho de campanha atualizado. Continua pausado.");
  } else {
    state.campaigns.unshift({ id: uid(), createdAt: new Date().toISOString(), ...record });
    logActivity("Rascunho de campanha gerado e salvo como pausado.");
    saveState("Rascunho de campanha salvo como pausado.");
  }
  campaignWizard = null;
  render();
}

function renderCampaigns() {
  const opportunityOptions = state.opportunities.map((item) => `<option value="${item.id}">${esc(item.name)}</option>`).join("");
  const filtered = state.campaigns.filter((item) => {
    const opportunity = state.opportunities.find((entry) => entry.id === item.opportunityId);
    return matchesFilterText([item.name, item.market, item.destination, opportunity?.name].join(" "), campaignFilter);
  });
  const items = filtered.map((item) => {
    const opportunity = state.opportunities.find((entry) => entry.id === item.opportunityId);
    return `<article class="card record">
      <div class="record-head"><div><h3>${esc(item.name)}</h3><p class="muted small">${esc(opportunity?.name || "Sem oportunidade vinculada")} · ${esc(item.market)}</p></div><span class="badge warn">PAUSADA</span></div>
      <div><div class="kv"><span>Orçamento planejado</span><b>${money(item.dailyBudget)}/dia</b></div><div class="kv"><span>Destino</span><b>${esc(item.destination || "Não definido")}</b></div><div class="kv"><span>Aprovação humana</span><b>${item.humanApproved ? "Registrada" : "Pendente"}</b></div></div>
      ${item.generatedBy === "campaign-generator" ? `<div class="kv"><span>Gerador</span><b>${item.blockedForSending ? "BLOQUEADO PARA ENVIO — AGUARDAR AUTORIZAÇÃO" : "Rascunho gerado"}</b></div>${item.calculator ? `<div class="kv"><span>Comissão/venda</span><b>${item.calculator.commissionPerSale != null ? money(item.calculator.commissionPerSale) : "Não confirmada"}</b></div><div class="kv"><span>CPA máximo (70%)</span><b>${item.calculator.maxCpa != null ? money(item.calculator.maxCpa) : "Não confirmado"}</b></div><p class="muted small">${esc(item.calculator.projectionLabel || "")}</p>` : ""}<div class="actions"><button class="btn secondary" data-generate-campaign="${item.opportunityId}">Regenerar rascunho</button></div>` : ""}
      <p class="small"><b>Palavras-chave:</b> ${esc(item.keywords || "Não informadas")}</p>
      <p class="small"><b>Negativas:</b> ${esc(item.negatives || "Não informadas")}</p>
      <p class="muted small">${esc(item.notes || "Sem observações.")}</p>
      <div class="actions"><button class="btn secondary" data-validate-campaign="${item.id}">Validar no backend</button><button class="btn secondary" data-send-paused="${item.id}">Enviar pausada ao Google Ads</button><button class="btn secondary" data-toggle-approval="${item.id}">${item.humanApproved ? "Remover aprovação local" : "Registrar aprovação local"}</button><button class="btn danger" data-delete="campaigns:${item.id}">Excluir</button></div>
      <p class="muted small">A aprovação local não publica nem ativa nada no Google Ads.</p>
    </article>`;
  }).join("");
  return `
    <p class="eyebrow">CAMPANHAS</p><h1>Google Ads pausado</h1>
    <p class="muted">Prepare estruturas para revisão humana. Não há botão de ativação e nenhuma conta real é alterada.</p>
    ${renderCampaignWizard()}
    <form class="panel" id="campaignForm" style="margin-top:18px">
      <h2>Nova campanha pausada</h2>
      <label>Nome<input name="name" required placeholder="US_Search_NonBrand_Paused"></label>
      <div class="form-grid">
        <label>Oportunidade<select name="opportunityId"><option value="">Sem vínculo</option>${opportunityOptions}</select></label>
        <label>Mercado<select name="market">${optionList(markets)}</select></label>
        <label>Orçamento planejado (USD/dia)<input name="dailyBudget" type="number" min="0" step="0.01" inputmode="decimal"></label>
        <label>Destino / presell<input name="destination" placeholder="URL ou caminho planejado"></label>
      </div>
      <label>Palavras-chave<textarea name="keywords" placeholder="Uma por linha, sem marca quando exigido."></textarea></label>
      <label>Palavras-chave negativas<textarea name="negatives" placeholder="Uma por linha."></textarea></label>
      <label>Títulos do anúncio<textarea name="headlines" placeholder="Um por linha, 3 a 15 títulos, até 30 caracteres."></textarea></label>
      <label>Descrições do anúncio<textarea name="descriptions" placeholder="Uma por linha, 2 a 4 descrições, até 90 caracteres."></textarea></label>
      <label>Textos adicionais<textarea name="ads" placeholder="Registre os textos para revisão."></textarea></label>
      <label>Observações<textarea name="notes"></textarea></label>
      <p class="muted small">Teto de orçamento de teste: US$ ${testBudgetCap()}/dia (limite de segurança local — valores acima são bloqueados).</p>
      <button class="btn">Salvar como pausada</button>
    </form>
    <form id="campaignFilterForm" class="toolbar" style="margin-top:12px"><input name="q" type="search" placeholder="Buscar por nome, mercado, destino ou oportunidade" value="${esc(campaignFilter)}" aria-label="Buscar campanhas" style="flex:1;min-width:180px"><button class="btn secondary">Buscar</button>${campaignFilter ? `<button class="btn secondary" type="button" id="campaignFilterClear">Limpar</button>` : ""}</form>
    <div class="section-head"><h2>Campanhas preparadas</h2><span class="pill">${filtered.length} de ${state.campaigns.length} pausadas</span></div>
    <section class="grid">${items || empty("Nenhuma campanha preparada", "Crie uma estrutura pausada para revisão.")}</section>`;
}

function buildPresellDraft(item) {
  const priceLine = item.price ? `Preço informado na página oficial: ${money(item.price)}.` : "Preço: conferir na página oficial antes de publicar.";
  const ctaLine = item.affiliateUrl ? `Ver a oferta oficial: ${item.affiliateUrl}` : "Ver a oferta oficial (link de afiliado a confirmar antes de publicar).";
  const notes = [
    `TÍTULO: ${item.name || "Produto"}`,
    ``,
    `DOR: ${item.pain || "Preencher com a dor verificada na página oficial."}`,
    ``,
    `BENEFÍCIO / PROMESSA: ${item.promise || "Preencher com a promessa da página oficial."}`,
    ``,
    `PROVA: ${item.evidence || "Preencher somente com provas mostradas na página oficial."}`,
    ``,
    `ÂNGULO: ${item.angle || "—"}`,
    `PÚBLICO: ${item.audience || "—"}`,
    ``,
    `CHAMADA PARA AÇÃO: ${ctaLine}`,
    ``,
    `DISCLOSURE DE AFILIADO: Este conteúdo contém links de afiliado. Se você comprar por eles, posso receber uma comissão, sem custo extra para você.`,
    ``,
    priceLine,
    `RASCUNHO — revisar antes de publicar. Nada aqui foi publicado automaticamente.`
  ].join("\n");
  return { title: item.name ? `Presell — ${item.name}` : "Presell — rascunho", offer: item.name || "", status: "Rascunho", url: "", disclosure: true, linksChecked: false, notes };
}

function renderPresell() {
  const opportunityOptions = state.opportunities.map((item) => `<option value="${item.id}">${esc(item.name)}</option>`).join("");
  const items = state.presells.map((item) => `
    <article class="card record">
      <div class="record-head"><div><h3>${esc(item.title)}</h3><p class="muted small">${esc(item.offer || "Oferta não informada")}</p></div><span class="badge">${esc(item.status)}</span></div>
      ${item.url ? `<p class="small"><a href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">${esc(item.url)}</a></p>` : `<p class="muted small">URL ainda não definida.</p>`}
      <div class="meta"><span class="badge ${item.disclosure ? "" : "danger"}">${item.disclosure ? "Disclosure registrada" : "Disclosure pendente"}</span><span class="badge ${item.linksChecked ? "" : "warn"}">${item.linksChecked ? "Links verificados" : "Links pendentes"}</span></div>
      <p class="muted small">${esc(item.notes || "Sem observações.")}</p>
      <div class="actions"><button class="btn danger" data-delete="presells:${item.id}">Excluir</button></div>
    </article>`).join("");
  return `
    <p class="eyebrow">PRESELL</p><h1>Páginas de pré-venda</h1>
    <p class="muted">Registre páginas, disclosure e verificações antes de qualquer publicação.</p>
    <form class="panel" id="presellGeneratorForm" style="margin-top:18px">
      <h2>Gerador de presell (rascunho)</h2>
      <p class="muted small">Gera a estrutura da presell a partir dos dados reais da oportunidade: título, dor, benefício, prova, CTA e disclosure. Sempre como rascunho para revisão — nada é publicado.</p>
      ${state.opportunities.length ? `<label>Oportunidade<select name="opportunityId">${opportunityOptions}</select></label><button class="btn">Gerar rascunho de presell</button>` : `<p class="muted small">Cadastre primeiro uma oportunidade em Ofertas para gerar a presell dela.</p>`}
    </form>
    <form class="panel" id="presellForm" style="margin-top:18px">
      <h2>Nova presell</h2>
      <label>Título<input name="title" required></label>
      <div class="form-grid">
        <label>Oferta relacionada<input name="offer"></label>
        <label>Status<select name="status">${optionList(["Rascunho", "Em revisão", "Aprovada localmente", "Publicada externamente"])}</select></label>
      </div>
      <label>URL<input name="url" type="url" placeholder="https://"></label>
      <label class="check"><input name="disclosure" type="checkbox"> Disclosure de afiliado incluída</label>
      <label class="check"><input name="linksChecked" type="checkbox"> Links e redirecionamentos verificados</label>
      <label>Observações<textarea name="notes" placeholder="Preço, condições, riscos e itens a confirmar."></textarea></label>
      <button class="btn">Salvar presell</button>
    </form>
    <div class="section-head"><h2>Presells cadastradas</h2><span class="pill">${state.presells.length} registros</span></div>
    <section class="grid">${items || empty("Nenhuma presell cadastrada", "Cadastre um rascunho para revisão.")}</section>`;
}

function renderMetricsPanel() {
  const totals = state.opportunities.reduce((acc, item) => { acc.invested += Number(item.invested) || 0; acc.revenue += Number(item.revenue) || 0; acc.sales += Number(item.sales) || 0; return acc; }, { invested: 0, revenue: 0, sales: 0 });
  const roi = totals.invested > 0 ? ((totals.revenue - totals.invested) / totals.invested) * 100 : null;
  const withNumbers = state.opportunities.filter((item) => Number(item.invested) > 0 || Number(item.revenue) > 0).length;
  return `<section class="panel" style="margin-top:12px">
      <p class="eyebrow">PAINEL DE MÉTRICAS</p><h2>Resultados registrados</h2>
      <p class="muted small">Estes números vêm somente dos registros que você cadastrou nas oportunidades. Nenhuma métrica é simulada ou importada sem conexão.</p>
      <div class="kv"><span>Investimento registrado</span><b>${money(totals.invested, "BRL")}</b></div>
      <div class="kv"><span>Faturamento registrado</span><b>${money(totals.revenue, "BRL")}</b></div>
      <div class="kv"><span>Vendas registradas</span><b>${totals.sales}</b></div>
      <div class="kv"><span>ROI registrado</span><b>${roi === null ? "—" : `${roi.toFixed(0)}%`}</b></div>
      <div class="kv"><span>Oportunidades com números</span><b>${withNumbers} de ${state.opportunities.length}</b></div>
      <h3 style="margin-top:14px">Google Ads (tempo real)</h3>
      <div class="kv"><span>Status</span><b>Não conectado</b></div>
      <p class="muted small">As métricas em tempo real dependem dos segredos do Google Ads no backend (GOOGLE_ADS_CLIENT_ID, GOOGLE_ADS_CLIENT_SECRET e GOOGLE_ADS_REFRESH_TOKEN), ainda não configurados. Sem eles, CPC, EPC, impressões e cliques não são mostrados. Use o botão abaixo para conferir o status no backend.</p>
      <div class="toolbar"><button class="btn secondary" type="button" id="adsStatusButton">Verificar status no backend</button><button class="btn secondary" type="button" id="adsMetricsButton">Consultar métricas (Google Ads)</button></div>
      <p id="adsStatusResult" class="muted small"></p>
      <p id="adsMetricsResult" class="muted small">Métricas reais só aparecem após configurar os 4 segredos no backend. Sem eles, a consulta retorna 401/503 — nenhum valor é simulado.</p>
    </section>`;
}

function renderReports() {
  const authorized = state.opportunities.filter((item) => item.authorization === "Autorização escrita confirmada").length;
  const activity = state.activity.map((item) => `<div class="kv"><span>${esc(item.text)}</span><small class="muted">${new Date(item.at).toLocaleString("pt-BR")}</small></div>`).join("");
  return `
    <p class="eyebrow">RELATÓRIOS</p><h1>Histórico local</h1>
    <p class="muted">Resumo dos registros salvos neste aparelho. Não inclui vendas, gastos ou resultados externos não conectados.</p>
    <section class="grid two" style="margin-top:18px">
      <article class="card"><h3>Operação</h3><div class="kv"><span>Investigações</span><b>${state.hunts.length}</b></div><div class="kv"><span>Oportunidades</span><b>${state.opportunities.length}</b></div><div class="kv"><span>Autorizadas por escrito</span><b>${authorized}</b></div><div class="kv"><span>Campanhas pausadas</span><b>${state.campaigns.length}</b></div><div class="kv"><span>Presells</span><b>${state.presells.length}</b></div></article>
      <article class="card"><h3>Backup local</h3><p class="muted small">Exporte seus registros em JSON ou importe um backup anterior. Guarde o arquivo em local seguro.</p><div class="toolbar"><button class="btn" id="exportButton">Exportar JSON</button><label class="btn secondary" for="importFile">Importar JSON</label><input id="importFile" type="file" accept="application/json" hidden></div></article>
    </section>
    ${renderMetricsPanel()}
    <section class="panel" style="margin-top:12px">
      <h2>Integração com backend original</h2>
      <p class="muted small">Informe apenas a URL pública HTTPS da futura API. Não cole senhas, tokens ou chaves privadas neste aplicativo.</p>
      <form id="backendForm" class="grid">
        <label>URL da API<input name="backendUrl" type="url" placeholder="https://api.exemplo.com" value="${esc(state.settings.backendUrl)}"></label>
        <div class="toolbar"><button class="btn secondary">Salvar URL</button><button class="btn" type="button" id="healthButton">Testar /health</button></div>
      </form>
      <p id="healthResult" class="muted small">Nenhum teste realizado nesta sessão.</p>
      <h3 style="margin-top:16px">Banco centralizado</h3>
      <p class="muted small">Sincronize os registros entre celular e computador pelo backend. A chave é pedida aqui, usada só nesta ação e não fica salva no aparelho. Ao baixar, registros locais são preservados e duplicados são ignorados. Campanhas continuam pausadas.</p>
      <form id="syncForm" class="grid">
        <label>Chave de sincronização<input name="syncKey" type="password" autocomplete="off" placeholder="Sua chave da KAREN"></label>
        <div class="toolbar"><button class="btn" type="button" id="syncUploadButton">Enviar para o banco</button><button class="btn secondary" type="button" id="syncDownloadButton">Baixar do banco</button></div>
      </form>
      <p id="syncResult" class="muted small"></p>
    </section>
    <section class="panel" style="margin-top:12px"><h2>Atividades recentes</h2>${activity || `<p class="muted">Nenhuma atividade registrada ainda.</p>`}</section>`;
}

function flookPacket(task) {
  return {
    schema: "karen-flook-task-v1",
    task,
    karenSnapshot: {
      opportunities: state.opportunities,
      campaigns: state.campaigns.map((campaign) => ({ ...campaign, status: "PAUSADA" })),
      presells: state.presells,
      hunts: state.hunts,
      producerEvents: state.producerEvents
    },
    safety: {
      campaignsMustRemainPaused: true,
      doNotSpendMoney: true,
      doNotActivateAds: true,
      doNotChangeGoogleAds: true,
      humanApprovalRequired: true
    },
    expectedResponseSchema: "karen-flook-result-v1"
  };
}
function renderFlook() {
  const tasks = state.flookTasks.map((item) => `
    <article class="card record">
      <div class="record-head"><div><h3>${esc(item.title)}</h3><p class="muted small">${esc(item.type)} · ${new Date(item.createdAt).toLocaleString("pt-BR")}</p></div><span class="badge">${esc(item.status)}</span></div>
      <p class="small">${esc(item.objective)}</p>
      ${item.context ? `<p class="muted small">${esc(item.context)}</p>` : ""}
      <div class="actions"><button class="btn" data-share-flook="${item.id}">Enviar ao Flook</button><button class="btn secondary" data-copy-flook="${item.id}">Copiar tarefa</button><button class="btn danger" data-delete="flookTasks:${item.id}">Excluir</button></div>
    </article>`).join("");
  const inbox = state.flookInbox.map((item) => `
    <article class="card record">
      <div class="record-head"><div><h3>${esc(item.title || "Resultado do Flook")}</h3><p class="muted small">${new Date(item.importedAt).toLocaleString("pt-BR")}</p></div><span class="badge">RECEBIDO</span></div>
      <p class="small">${esc(item.summary || "Sem resumo.")}</p>
      ${item.nextSteps ? `<p class="muted small"><b>Próximos passos:</b> ${esc(Array.isArray(item.nextSteps) ? item.nextSteps.join(" · ") : item.nextSteps)}</p>` : ""}
    </article>`).join("");
  return `
    <p class="eyebrow">INTEGRAÇÃO FLOOK</p><h1>KAREN ↔ Flook</h1>
    <p class="muted">Crie uma tarefa, envie para o Flook pelo compartilhamento do Android e importe o arquivo de resultado quando ele responder. Nada sai do aparelho sem você confirmar o envio.</p>
    <section class="notice"><div class="notice-icon">✦</div><div><b>Controle continua com você</b><p>O Flook pode pesquisar, analisar e preparar estruturas. Campanhas importadas entram sempre pausadas e nenhuma conta real é alterada.</p></div></section>
    <form class="panel" id="flookTaskForm" style="margin-top:18px">
      <h2>Nova tarefa para o Flook</h2>
      <label>Título<input name="title" required placeholder="Ex.: Validar ofertas para Google Ads Search"></label>
      <label>Tipo<select name="type">${optionList(["Pesquisa Global Hunter", "Análise de oportunidade", "Preparar campanha pausada", "Criar ou revisar presell", "Relatório", "Outra tarefa"])}</select></label>
      <label>Objetivo<textarea name="objective" required placeholder="Descreva exatamente o resultado que você quer receber."></textarea></label>
      <label>Contexto e limites<textarea name="context" placeholder="Mercados, orçamento planejado, fontes e restrições. Não cole senhas ou tokens."></textarea></label>
      <button class="btn">Criar tarefa</button>
    </form>
    <section class="panel" style="margin-top:12px">
      <h2>Receber resultado do Flook</h2>
      <p class="muted small">Importe o JSON de resultado gerado pelo Flook. Oportunidades, investigações, presells e campanhas pausadas serão acrescentadas aos registros locais.</p>
      <div class="toolbar"><label class="btn" for="flookImportFile">Importar resultado</label><input id="flookImportFile" type="file" accept="application/json" hidden></div>
    </section>
    <div class="section-head"><h2>Tarefas</h2><span class="pill">${state.flookTasks.length} registros</span></div>
    <section class="grid">${tasks || empty("Nenhuma tarefa criada", "Crie a primeira tarefa para o Flook acima.")}</section>
    <div class="section-head"><h2>Resultados recebidos</h2><span class="pill">${state.flookInbox.length} registros</span></div>
    <section class="grid">${inbox || empty("Nenhum resultado importado", "Os resultados do Flook aparecerão aqui.")}</section>`;
}

const views = { executive: renderExecutive, hunter: renderHunter, adlibrary: renderAdLibrary, "meta-intelligence": renderMetaIntelligence, opportunities: renderOpportunities, campaigns: renderCampaigns, presell: renderPresell, reports: renderReports, flook: renderFlook };

function render() {
  const route = currentRoute();
  document.getElementById("app").innerHTML = views[route]();
  document.querySelectorAll("[data-route]").forEach((button) => button.classList.toggle("active", button.dataset.route === route));
  document.getElementById("connectionStatus").textContent = apiStatusConfigured ? "FLOOK INTEGRADO · API CONFIGURADA" : "FLOOK INTEGRADO · API NÃO CONECTADA — VERIFICAR STATUS";
  refreshApiStatus();
  bindViewEvents();
  // Painel Executivo e Global Hunter preferem os dados do backend
  // (GET /api/hunter/results); a busca é assíncrona, limitada a 1 vez
  // a cada 5 minutos, e re-renderiza ao concluir. Falha não quebra nada.
  if (route === "executive" || route === "hunter") loadBackendHunter();
  // Meta Ads Intelligence: GET /api/meta-intelligence no backend; sem
  // ele, a tela segue com os lançamentos locais do Hunter. Mesmo
  // throttle de 5 minutos e mesmo aviso honesto de indisponibilidade.
  if (route === "executive" || route === "meta-intelligence") loadBackendMetaIntelligence();
  window.scrollTo({ top: 0, behavior: "instant" });
}

function formData(form) {
  return Object.fromEntries(new FormData(form).entries());
}
function addRecord(collection, record, message) {
  state[collection].unshift({ id: uid(), createdAt: new Date().toISOString(), ...record });
  logActivity(message);
  saveState(message);
  render();
}

function bindViewEvents() {
  document.querySelectorAll("[data-go]").forEach((button) => button.addEventListener("click", () => go(button.dataset.go)));
  document.querySelectorAll("[data-delete]").forEach((button) => button.addEventListener("click", () => {
    const [collection, id] = button.dataset.delete.split(":");
    if (!confirm("Excluir este registro local?")) return;
    state[collection] = state[collection].filter((item) => item.id !== id);
    logActivity("Registro local excluído.");
    saveState("Registro excluído.");
    render();
  }));

  document.getElementById("calculatorForm")?.addEventListener("submit",e=>{e.preventDefault();const d=formData(e.target);const commission=Number(d.commission),conv=Number(d.conversion)/100,margin=Number(d.margin)/100;const cpa=commission*(1-margin);const cpc=cpa*conv;const sales=Number(d.budget)&&commission?Number(d.budget)/commission:0;document.getElementById("calculatorResult").textContent=`CPA máximo: US$ ${cpa.toFixed(2)} · CPC máximo: US$ ${cpc.toFixed(2)} · Ponto de equilíbrio do teste: ${sales.toFixed(2)} vendas. ESTIMATIVA — sem dados reais de CPC/conversão.`;});
  document.getElementById("linkGuardForm")?.addEventListener("submit",async e=>{e.preventDefault();const url=formData(e.target).url;const out=document.getElementById("linkGuardResult");if(!url.startsWith("https://")){out.textContent="Alerta: URL sem HTTPS/SSL.";return;}out.textContent="Verificando...";try{const r=await fetchWithTimeout(`${state.settings.backendUrl}/api/link-guard`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({url})});const d=await r.json().catch(()=>({}));if(!r.ok){out.textContent="Backend Link Guard indisponível.";return;}const chain=Array.isArray(d.chain)?d.chain:[];out.textContent=`Status ${d.status ?? "—"} · destino final ${d.finalUrl || url} · ${chain.length} etapa(s). ${d.warning || ""}`.trim();}catch(error){out.textContent=fetchErrorMessage(error,"Não foi possível confirmar disponibilidade pelo backend.");}});
  const adLibraryForm = document.getElementById("adLibraryForm");
  adLibraryForm?.addEventListener("submit", (event) => { event.preventDefault(); const d = formData(adLibraryForm); if (adLibraryRunSearch({ term: d.term, country: d.country, kind: d.kind, exact: Boolean(d.exact), status: d.status })) render(); });
  document.querySelectorAll("[data-adlibrary-quick]").forEach((button) => button.addEventListener("click", () => { const [term, country] = button.dataset.adlibraryQuick.split("|"); if (adLibraryRunSearch({ term, country })) render(); }));
  document.querySelectorAll("[data-adlibrary-to-opportunity]").forEach((button) => button.addEventListener("click", () => { adLibraryPrefill = button.dataset.adlibraryToOpportunity || ""; go("opportunities"); }));
  // Meta Ads Intelligence (v23): filtros, atualizar backend e gerar
  // rascunho pausado por oportunidade (reaproveita o gerador existente).
  document.getElementById("metaIntelFilterForm")?.addEventListener("submit", (event) => { event.preventDefault(); metaIntelFilters = formData(event.target); render(); });
  document.getElementById("metaIntelFilterClear")?.addEventListener("click", () => { metaIntelFilters = { country: "", language: "", platform: "", date: "", eventType: "" }; render(); });
  document.getElementById("metaIntelBackendRefreshButton")?.addEventListener("click", () => loadBackendMetaIntelligence(true));
  document.querySelectorAll("[data-generate-campaign-meta]").forEach((button) => button.addEventListener("click", () => metaSaveAndGenerate(button.dataset.generateCampaignMeta)));
  const huntForm = document.getElementById("huntForm");
  huntForm?.addEventListener("submit", (event) => { event.preventDefault(); addRecord("hunts", formData(huntForm), "Investigação do Global Hunter salva."); });
  // Pesquisa automática do Global Hunter: botão destacado, atualizar, filtros,
  // salvar resultado individual e salvar todas as válidas (nunca DESCARTADO).
  document.getElementById("hunterSearchButton")?.addEventListener("click", runHunterSearch);
  document.getElementById("hunterRefreshButton")?.addEventListener("click", runHunterSearch);
  document.getElementById("hunterBackendRefreshButton")?.addEventListener("click", () => loadBackendHunter(true));
  document.getElementById("hunterFilterForm")?.addEventListener("submit", (event) => { event.preventDefault(); hunterFilters = formData(event.target); render(); });
  document.getElementById("hunterFilterClear")?.addEventListener("click", () => { hunterFilters = { country: "", language: "", category: "", date: "" }; render(); });
  document.getElementById("hunterSaveAllButton")?.addEventListener("click", hunterSaveAllValid);
  document.querySelectorAll("[data-save-hunter-result]").forEach((button) => button.addEventListener("click", () => hunterSaveResult(button.dataset.saveHunterResult)));
  const producerEventForm=document.getElementById("producerEventForm");
  producerEventForm?.addEventListener("submit",(event)=>{event.preventDefault();const record=formData(producerEventForm);if(state.producerEvents.some(i=>producerEventKey(i)===producerEventKey(record))){toast("Cadastro já existe; não foi duplicado.");return;}addRecord("producerEvents",record,"Produtor/evento salvo no Radar.");});
  const wordpressImportForm=document.getElementById("wordpressImportForm");
  wordpressImportForm?.addEventListener("submit",async(event)=>{event.preventDefault();const base=formData(wordpressImportForm).wordpressUrl.trim().replace(/\/$/,"");const result=document.getElementById("wordpressResult");if(!/^https:\/\//.test(base)){result.textContent="Informe uma URL HTTPS válida do WordPress.";return;}state.settings.wordpressUrl=base;saveState();result.textContent="Consultando WordPress...";try{let imported=0,skipped=0,fetchFailed=0;for(const type of ["posts","pages"]){const response=await fetchWithTimeout(`${base}/wp-json/wp/v2/${type}?per_page=50&_fields=title,link,date,excerpt,content`);if(!response.ok){fetchFailed++;continue;}const items=await response.json();for(const item of items){const title=(item.title?.rendered||"").replace(/<[^>]+>/g,"").trim();const text=`${title} ${item.excerpt?.rendered||""} ${item.content?.rendered||""}`.replace(/<[^>]+>/g," ");if(/privacy|terms of service|contact us|política|cookies/i.test(title)||!/(workshop|webinar|masterclass|summit|congresso|lançamento|lancamento|evento)/i.test(text)){skipped++;continue;}const category=/webinar/i.test(text)?"Webinar":/masterclass/i.test(text)?"Masterclass":/workshop/i.test(text)?"Workshop":/summit|congresso/i.test(text)?"Summit/congresso online":/livro/i.test(text)?"Lançamento de livro":"Lançamento de produto digital";const affiliate=/afiliad|affiliate|comissão|commission/i.test(text);const record={producer:"",company:base,eventTitle:title,category,source:"WordPress",eventDate:"",publishedDate:item.date||"",officialUrl:item.link||"",registrationUrl:"",affiliateUrl:"",commission:"",classification:affiliate?"B":"C",affiliatePossibility:affiliate?"Não verificado":"Não verificado",approvalStatus:"Não solicitado",paidTrafficRules:"Não verificado",notes:"Importado do WordPress (fonte: WordPress). Data do evento não informada — a data guardada é a de publicação do post/página. Verificar produtor, data do evento, comissão, regras e aprovação na fonte oficial."};if(state.producerEvents.some(i=>producerEventKey(i)===producerEventKey(record))){skipped++;continue;}state.producerEvents.unshift({id:uid(),createdAt:new Date().toISOString(),...record});imported++;}}if(fetchFailed===2){result.textContent="Não consegui ler a API pública desse WordPress. Confira a URL e se /wp-json está acessível.";return;}logActivity(`WordPress importado para o Radar: ${imported} novos registros.`);saveState(`WordPress: ${imported} importados, ${skipped} ignorados/duplicados${fetchFailed ? `, ${fetchFailed} consulta(s) falhou(aram)` : ""}.`);render();}catch(error){result.textContent=fetchErrorMessage(error,"Não consegui ler a API pública desse WordPress. Confira a URL e se /wp-json está acessível.");}});
  const producerEventFilter=document.getElementById("producerEventFilter");
  producerEventFilter?.addEventListener("submit",(event)=>{event.preventDefault();producerEventFilters=formData(producerEventFilter);render();});
  document.getElementById("opportunityFilterForm")?.addEventListener("submit", (event) => { event.preventDefault(); opportunityFilter = formData(event.target).q || ""; render(); });
  document.getElementById("opportunityFilterClear")?.addEventListener("click", () => { opportunityFilter = ""; render(); });
  document.getElementById("campaignFilterForm")?.addEventListener("submit", (event) => { event.preventDefault(); campaignFilter = formData(event.target).q || ""; render(); });
  document.getElementById("campaignFilterClear")?.addEventListener("click", () => { campaignFilter = ""; render(); });
  document.querySelectorAll("[data-convert-hunt]").forEach((button) => button.addEventListener("click", () => {
    const hunt = state.hunts.find((item) => item.id === button.dataset.convertHunt);
    if (!hunt) return;
    if (state.opportunities.some((o) => o.huntId === hunt.id || (o.name === hunt.title && o.market === hunt.market))) { toast("Esta investigação já foi convertida em oportunidade."); go("opportunities"); return; }
    addRecord("opportunities", { huntId: hunt.id, name: hunt.title, network: "Outra", market: hunt.market, price: "", commission: "", epc: "", authorization: "Não verificado", evidenceUrl: "", affiliateUrl: "", notes: hunt.notes }, "Investigação convertida em oportunidade.");
    hunt.status = "Promovida a oportunidade";
    logActivity("Investigação marcada como promovida a oportunidade.");
    saveState();
    render();
    go("opportunities");
  }));

  const opportunityForm = document.getElementById("opportunityForm");
  opportunityForm?.addEventListener("submit", (event) => { event.preventDefault(); const data = formData(opportunityForm); data.isMainFocus = Boolean(data.isMainFocus); if (data.isMainFocus) state.opportunities.forEach((item) => { item.isMainFocus = false; }); adLibraryPrefill = ""; addRecord("opportunities", data, "Oportunidade salva."); });
  document.querySelectorAll("[data-generate-campaign]").forEach((button) => button.addEventListener("click", () => startCampaignWizard(button.dataset.generateCampaign)));
  document.querySelectorAll("[data-generate-campaign-hunter]").forEach((button) => button.addEventListener("click", () => {
    const r = hunterFindResult(button.dataset.generateCampaignHunter);
    if (!r) { toast("Resultado não encontrado."); return; }
    let opp = state.opportunities.find((o) => o.hunterResultId === (r.id || hunterResultKey(r)) || (o.name === r.name && o.producer === (r.producer || "")));
    if (!opp) {
      opp = { id: uid(), createdAt: new Date().toISOString(), ...hunterResultToOpportunity(r) };
      state.opportunities.unshift(opp);
      logActivity("Resultado da pesquisa automática salvo como oportunidade (AGUARDAR AUTORIZAÇÃO).");
      saveState();
    }
    startCampaignWizard(opp.id);
  }));
  // Assistente de campanha: navegação entre passos, troca de oferta,
  // salvar rascunho pausado (com dedup) e cancelar.
  document.querySelectorAll("[data-wizard-goto]").forEach((button) => button.addEventListener("click", () => {
    if (!campaignWizard) return;
    if (campaignWizard.step === 6) {
      const input = document.querySelector('input[name="wizardBudget"]');
      if (input && Number(input.value) > 0) {
        campaignWizard.dailyBudget = Number(input.value);
        const opp = wizardOpportunity();
        if (opp) campaignWizard.draft = generateCampaignDraft(opp, { dailyBudget: campaignWizard.dailyBudget });
      }
    }
    campaignWizard.step = Number(button.dataset.wizardGoto);
    render();
  }));
  document.getElementById("wizardOfferSelect")?.addEventListener("change", (event) => {
    const opp = state.opportunities.find((item) => item.id === event.target.value);
    if (!opp || !campaignWizard) return;
    campaignWizard.opportunityId = opp.id;
    campaignWizard.draft = generateCampaignDraft(opp);
    campaignWizard.dailyBudget = "";
    campaignWizard.step = 2;
    render();
  });
  document.querySelector("[data-wizard-save]")?.addEventListener("click", saveWizardCampaign);
  document.querySelector("[data-wizard-cancel]")?.addEventListener("click", () => { campaignWizard = null; render(); });
  document.querySelectorAll("[data-create-campaign]").forEach((button) => button.addEventListener("click", () => {
    const opportunity = state.opportunities.find((item) => item.id === button.dataset.createCampaign);
    if (!opportunity) return;
    addRecord("campaigns", { name: `${opportunity.name} — Search Paused`, opportunityId: opportunity.id, market: opportunity.market, dailyBudget: "", destination: "", keywords: "", negatives: "", ads: "", notes: "Estrutura inicial para revisão humana.", status: "PAUSADA", humanApproved: false }, "Campanha pausada preparada.");
    go("campaigns");
  }));

  // Validação local antes de pedir a chave da API: validateCampaignLocal
  // (global, junto ao gerador) — orçamento>0, dentro do teto, URL HTTPS,
  // keywords, 3–15 títulos (≤30 caracteres), 2–4 descrições (≤90) e
  // nenhum termo bloqueado nos textos.

  async function campaignApi(item, path) {
    const base = state.settings.backendUrl;
    if (!base) { toast("Informe a URL do backend em Relatórios."); return; }
    if (!item.humanApproved) { toast("Registre a aprovação local antes de continuar."); return; }
    const localErrors = validateCampaignLocal(item);
    if (localErrors.length) { toast(`Revise a campanha: ${localErrors.join("; ")}.`); return; }
    const apiKey = prompt("Digite a chave do backend KAREN. Ela não será salva.");
    if (!apiKey) return;
    const lines = (value) => String(value || "").split(/\n|,/).map((entry) => entry.trim()).filter(Boolean);
    const payload = { name: item.name, dailyBudget: Number(item.dailyBudget), finalUrl: item.destination, keywords: lines(item.keywords), negativeKeywords: lines(item.negatives), headlines: lines(item.headlines), descriptions: lines(item.descriptions), humanApproved: true, confirmPaused: true };
    try {
      const response = await fetchWithTimeout(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Karen-Api-Key": apiKey }, body: JSON.stringify(payload) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || `Backend respondeu ${response.status}`);
      logActivity(path.includes("create-paused") ? "Campanha enviada ao Google Ads como pausada." : "Campanha validada no backend; nada foi criado.");
      saveState(path.includes("create-paused") ? "Campanha criada pausada no Google Ads." : "Validação aprovada. Nada foi criado.");
    } catch (error) { toast(`Falha: ${error.message}`); }
  }
  document.querySelectorAll("[data-validate-campaign]").forEach((button) => button.addEventListener("click", () => {
    const item = state.campaigns.find((entry) => entry.id === button.dataset.validateCampaign);
    if (item) campaignApi(item, "/api/google-ads/campaigns/validate");
  }));
  document.querySelectorAll("[data-send-paused]").forEach((button) => button.addEventListener("click", () => {
    const item = state.campaigns.find((entry) => entry.id === button.dataset.sendPaused);
    if (item && confirm("Criar esta campanha no Google Ads somente como PAUSADA? Nenhum anúncio será ativado.")) campaignApi(item, "/api/google-ads/campaigns/create-paused");
  }));
  const campaignForm = document.getElementById("campaignForm");
  campaignForm?.addEventListener("submit", (event) => { event.preventDefault(); const data = formData(campaignForm); if (Number(data.dailyBudget) > testBudgetCap()) { toast(`Orçamento acima do teto de teste (US$ ${testBudgetCap()}/dia). Ajuste antes de salvar.`); return; } const blockedFound = containsBlockedTerm([data.headlines, data.descriptions, data.ads, data.notes].filter(Boolean).join("\n")); if (blockedFound.length) { toast(`Termo bloqueado nos textos: ${[...new Set(blockedFound)].join(", ")}. Remova antes de salvar.`); return; } addRecord("campaigns", { ...data, status: "PAUSADA", humanApproved: false }, "Campanha salva como pausada."); });
  document.querySelectorAll("[data-toggle-approval]").forEach((button) => button.addEventListener("click", () => {
    const campaign = state.campaigns.find((item) => item.id === button.dataset.toggleApproval);
    if (!campaign) return;
    campaign.humanApproved = !campaign.humanApproved;
    campaign.status = "PAUSADA";
    logActivity(campaign.humanApproved ? "Aprovação local registrada; campanha continua pausada." : "Aprovação local removida.");
    saveState("Campanha continua pausada.");
    render();
  }));

  const presellForm = document.getElementById("presellForm");
  presellForm?.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = formData(presellForm);
    addRecord("presells", { ...data, disclosure: Boolean(data.disclosure), linksChecked: Boolean(data.linksChecked) }, "Presell salva.");
  });
  const generatePresellDraft = (opportunityId) => {
    const opportunity = state.opportunities.find((item) => item.id === opportunityId);
    if (!opportunity) { toast("Oportunidade não encontrada."); return; }
    addRecord("presells", buildPresellDraft(opportunity), "Rascunho de presell gerado a partir da oportunidade. Revise antes de publicar.");
  };
  document.getElementById("presellGeneratorForm")?.addEventListener("submit", (event) => {
    event.preventDefault();
    generatePresellDraft(formData(event.target).opportunityId);
  });
  document.querySelectorAll("[data-generate-presell]").forEach((button) => button.addEventListener("click", () => {
    generatePresellDraft(button.dataset.generatePresell);
    go("presell");
  }));
  document.getElementById("adsStatusButton")?.addEventListener("click", async () => {
    const result = document.getElementById("adsStatusResult");
    const base = state.settings.backendUrl;
    if (!base) { result.textContent = "Salve primeiro a URL HTTPS da API em Relatórios."; return; }
    result.textContent = "Consultando status no backend…";
    try {
      const response = await fetchWithTimeout(`${base}/api/google-ads/status`);
      const data = await response.json().catch(() => ({}));
      if (!response.ok) { result.textContent = `Backend respondeu com status ${response.status}. Google Ads continua não conectado.`; return; }
      result.textContent = data.configured ? "Google Ads configurado no backend." : `Google Ads não conectado. Faltando no backend: ${(data.missing || []).join(", ") || "verificação indisponível"}.`;
    } catch (error) {
      result.textContent = fetchErrorMessage(error, "Não foi possível alcançar o backend. Google Ads continua não conectado.");
    }
  });

  document.getElementById("adsMetricsButton")?.addEventListener("click", async () => {
    const result = document.getElementById("adsMetricsResult");
    const base = state.settings.backendUrl;
    if (!base) { result.textContent = "Salve primeiro a URL HTTPS da API em Relatórios."; return; }
    const apiKey = prompt("Chave da KAREN (X-Karen-Api-Key) para consultar as métricas. Ela é usada só nesta ação e não fica salva.");
    if (!apiKey) { result.textContent = "Consulta cancelada. Nenhuma métrica foi mostrada."; return; }
    result.textContent = "Consultando métricas reais no Google Ads (últimos 30 dias)…";
    try {
      const response = await fetchWithTimeout(`${base}/api/google-ads/metrics`, { headers: { "X-Karen-Api-Key": apiKey } });
      const data = await response.json().catch(() => ({}));
      if (response.status === 401) { result.textContent = "Não autorizado (401): chave inválida. Nenhuma métrica mostrada."; return; }
      if (response.status === 503) { result.textContent = `Integração não configurada (503). Faltando no backend: ${(data.missing || []).join(", ") || "segredos"}. Nenhuma métrica simulada.`; return; }
      if (!response.ok) { result.textContent = `Google Ads recusou a leitura (${response.status}). Nenhuma métrica mostrada.`; return; }
      // O Worker devolve { readOnly:true, period:"LAST_30_DAYS", metrics:{ results:[{ campaign:{id,name,status}, metrics:{impressions,clicks,cost_micros,conversions} }] } }
      const raw = data.metrics || {};
      const rows = Array.isArray(raw.results) ? raw.results : (Array.isArray(raw) ? raw : []);
      if (!rows.length) { result.textContent = "Leitura real concluída: nenhuma campanha com métricas nos últimos 30 dias (ou nenhuma campanha na conta)."; return; }
      result.textContent = rows.map((r) => {
        const c = r.campaign || {}; const m = r.metrics || {};
        const cost = m.cost_micros != null ? `US$ ${(Number(m.cost_micros) / 1000000).toFixed(2)}` : "—";
        return `${c.name || c.id || "Campanha"} (${c.status || "—"}): ${m.impressions ?? "—"} impressões · ${m.clicks ?? "—"} cliques · custo ${cost} · conversões ${m.conversions ?? "—"}`;
      }).join(" | ");
    } catch (error) {
      result.textContent = fetchErrorMessage(error, "Não foi possível alcançar o backend. Nenhuma métrica mostrada.");
    }
  });

  const flookTaskForm = document.getElementById("flookTaskForm");
  flookTaskForm?.addEventListener("submit", (event) => {
    event.preventDefault();
    addRecord("flookTasks", { ...formData(flookTaskForm), status: "Pronta para enviar" }, "Tarefa para o Flook criada.");
  });
  document.querySelectorAll("[data-copy-flook]").forEach((button) => button.addEventListener("click", async () => {
    const task = state.flookTasks.find((item) => item.id === button.dataset.copyFlook);
    if (!task) return;
    const text = `Flook, execute esta tarefa da KAREN e devolva o resultado no schema karen-flook-result-v1:\n\n${JSON.stringify(flookPacket(task), null, 2)}`;
    try { await navigator.clipboard.writeText(text); toast("Tarefa copiada. Cole na conversa com o Flook."); }
    catch { toast("Não foi possível copiar automaticamente."); }
  }));
  document.querySelectorAll("[data-share-flook]").forEach((button) => button.addEventListener("click", async () => {
    const task = state.flookTasks.find((item) => item.id === button.dataset.shareFlook);
    if (!task) return;
    const text = `Flook, execute esta tarefa da KAREN e devolva o resultado no schema karen-flook-result-v1:\n\n${JSON.stringify(flookPacket(task), null, 2)}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: `KAREN → Flook: ${task.title}`, text });
        task.status = "Enviada pelo aparelho";
        logActivity("Tarefa da KAREN compartilhada com o Flook.");
      } else {
        await navigator.clipboard.writeText(text);
        task.status = "Copiada para colar"; // copiado ≠ enviado
        logActivity("Tarefa da KAREN copiada para colar no Flook.");
        toast("Tarefa copiada. Cole na conversa com o Flook.");
      }
      saveState();
      render();
    } catch {
      toast("Envio cancelado. A tarefa continua salva.");
    }
  }));
  document.getElementById("flookImportFile")?.addEventListener("change", async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (parsed?.schema !== "karen-flook-result-v1") throw new Error("schema");
      const append = (collection, records) => {
        if (!Array.isArray(records)) return;
        records.forEach((record) => {
          if (!record || typeof record !== "object") return;
          const sourceId = record.id;
          if (sourceId && state[collection].some((i) => i.id === sourceId || i.flookId === sourceId)) return; // reimport não duplica
          state[collection].unshift({ ...record, id: uid(), createdAt: new Date().toISOString(), ...(sourceId ? { flookId: sourceId } : {}) });
        });
      };
      append("hunts", parsed.hunts);
      if(Array.isArray(parsed.producerEvents)) parsed.producerEvents.forEach(record=>{if(!record||typeof record!=="object")return;const sourceId=record.id;if((sourceId&&state.producerEvents.some(i=>i.id===sourceId||i.flookId===sourceId))||state.producerEvents.some(i=>producerEventKey(i)===producerEventKey(record)))return;state.producerEvents.unshift({...record,id:uid(),createdAt:new Date().toISOString(),...(sourceId?{flookId:sourceId}:{})})});
      append("opportunities", parsed.opportunities);
      append("presells", parsed.presells);
      if (Array.isArray(parsed.campaigns)) parsed.campaigns.forEach((campaign) => { if (!campaign || typeof campaign !== "object") return; const sourceId = campaign.id; if (sourceId && state.campaigns.some((i) => i.id === sourceId || i.flookId === sourceId)) return; state.campaigns.unshift({ ...campaign, id: uid(), createdAt: new Date().toISOString(), ...(sourceId ? { flookId: sourceId } : {}), status: "PAUSADA", humanApproved: false }); });
      state.flookInbox.unshift({ id: uid(), importedAt: new Date().toISOString(), title: parsed.title, summary: parsed.summary, nextSteps: parsed.nextSteps });
      logActivity("Resultado do Flook importado para a KAREN.");
      saveState("Resultado do Flook importado. Campanhas mantidas pausadas.");
      render();
    } catch {
      toast("Arquivo inválido. Use um resultado karen-flook-result-v1.");
    }
  });

  document.getElementById("installButton")?.addEventListener("click", async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    render();
  });

  document.getElementById("exportButton")?.addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `karen-ads-backup-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(link.href);
    toast("Backup JSON exportado.");
  });
  document.getElementById("importFile")?.addEventListener("change", async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (!parsed || typeof parsed !== "object") throw new Error("invalid");
      state = normalizeState(parsed); // coleções corrompidas voltam ao padrão vazio; campanhas, PAUSADA
      logActivity("Backup JSON importado.");
      saveState("Backup importado. Campanhas mantidas pausadas.");
      render();
    } catch {
      toast("Arquivo inválido. Nada foi importado.");
    }
  });

  const backendForm = document.getElementById("backendForm");
  backendForm?.addEventListener("submit", (event) => {
    event.preventDefault();
    state.settings.backendUrl = formData(backendForm).backendUrl.trim().replace(/\/$/, "");
    logActivity("URL da futura API salva localmente.");
    saveState("URL da API salva. Nenhuma sincronização foi feita.");
    render();
  });
  document.getElementById("healthButton")?.addEventListener("click", async () => {
    const result = document.getElementById("healthResult");
    const base = state.settings.backendUrl;
    if (!base) { result.textContent = "Salve primeiro a URL HTTPS da API."; return; }
    result.textContent = "Testando conexão…";
    try {
      const response = await fetchWithTimeout(`${base}/health`, { method: "GET" });
      result.textContent = response.ok ? "API respondeu ao teste /health." : `API respondeu com status ${response.status}.`;
    } catch (error) {
      result.textContent = fetchErrorMessage(error, "Não foi possível alcançar a API. Verifique URL, HTTPS e CORS.");
    }
  });
  const syncKeyValue = () => document.querySelector('#syncForm input[name="syncKey"]')?.value.trim() || "";
  const syncOut = () => document.getElementById("syncResult");
  document.getElementById("syncUploadButton")?.addEventListener("click", async () => {
    const out = syncOut(); const key = syncKeyValue();
    if (!key) { out.textContent = "Informe a chave de sincronização."; return; }
    out.textContent = "Enviando para o banco centralizado...";
    try {
      const payload = { ...state, campaigns: state.campaigns.map((c) => ({ ...c, status: "PAUSADA" })) };
      const r = await fetchWithTimeout(`${state.settings.backendUrl}/api/sync`, { method: "POST", headers: { "Content-Type": "application/json", "X-Karen-Api-Key": key }, body: JSON.stringify(payload) });
      const d = await r.json().catch(() => ({}));
      out.textContent = r.ok ? "Registros enviados ao banco centralizado. Campanhas mantidas pausadas." : (d.error || `Falha na sincronização (status ${r.status}).`);
      if (r.ok) { logActivity("Sincronização enviada ao banco centralizado."); saveState(); }
    } catch (error) { out.textContent = fetchErrorMessage(error, "Não foi possível alcançar o backend de sincronização."); }
  });
  document.getElementById("syncDownloadButton")?.addEventListener("click", async () => {
    const out = syncOut(); const key = syncKeyValue();
    if (!key) { out.textContent = "Informe a chave de sincronização."; return; }
    out.textContent = "Baixando do banco centralizado...";
    try {
      const r = await fetchWithTimeout(`${state.settings.backendUrl}/api/sync`, { headers: { "X-Karen-Api-Key": key } });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { out.textContent = d.error || `Falha ao baixar (status ${r.status}).`; return; }
      const remote = d.data;
      if (!remote) { out.textContent = "Banco centralizado ainda vazio. Envie primeiro deste aparelho."; return; }
      if (typeof remote !== "object") { out.textContent = "Dados do banco centralizado inválidos."; return; }
      let added = 0;
      for (const col of ["opportunities","campaigns","presells","hunts","producerEvents","flookTasks","flookInbox","activity"]) {
        const ids = new Set((state[col]||[]).map((i) => i.id));
        for (const item of Array.isArray(remote[col]) ? remote[col] : []) { if (item.id && !ids.has(item.id)) { state[col].push(item); added++; } }
      }
      state.campaigns = state.campaigns.map((c) => ({ ...c, status: "PAUSADA" }));
      logActivity(`Sincronização baixada do banco centralizado: ${added} registros novos.`);
      saveState();
      out.textContent = `Sincronização concluída: ${added} registro(s) novo(s) incorporado(s), locais preservados, campanhas pausadas.`;
    } catch (error) { out.textContent = fetchErrorMessage(error, "Não foi possível alcançar o backend de sincronização."); }
  });
}

document.querySelectorAll("[data-route]").forEach((button) => button.addEventListener("click", () => go(button.dataset.route)));
window.addEventListener("hashchange", render);
window.addEventListener("beforeinstallprompt", (event) => { event.preventDefault(); deferredInstallPrompt = event; if (currentRoute() === "executive") render(); });
if ("serviceWorker" in navigator && location.protocol.startsWith("http")) navigator.serviceWorker.register("./sw.js").catch(() => {});
render();
