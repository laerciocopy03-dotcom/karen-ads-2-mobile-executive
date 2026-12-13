const STORAGE_KEY = "karen-ads-2-mobile-executive-v1";
const routes = ["executive", "hunter", "opportunities", "campaigns", "presell", "reports", "flook"];
const markets = ["Estados Unidos", "Reino Unido", "Canadá", "Austrália", "Alemanha / DACH", "Espanha / América Latina", "Japão", "Outro"];
let deferredInstallPrompt = null;

const emptyState = () => ({
  opportunities: [],
  campaigns: [],
  presells: [],
  hunts: [],
  producerEvents: [],
  flookTasks: [],
  flookInbox: [],
  activity: [],
  settings: { backendUrl: "https://karen-google-ads-api.laerciocopy03.workers.dev", wordpressUrl: "https://featuredproducts2.com", testBudgetCapUsd: 10 }
});

const COLLECTIONS = ["opportunities", "campaigns", "presells", "hunts", "producerEvents", "flookTasks", "flookInbox", "activity"];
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
    <div class="section-head"><div><p class="eyebrow">ÁREAS DE TRABALHO</p><h2>Seu painel</h2></div><span class="pill">${pending} aguardando autorização</span></div>
    <section class="modules">
      ${moduleCard("hunter", "◎", "Global Hunter", "Pesquisa internacional")}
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
    <p class="muted">Organize alvos de pesquisa por mercado prioritário. Este módulo registra sua investigação; ele ainda não busca dados externos automaticamente.</p>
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
        <div class="actions"><button class="btn secondary" data-create-campaign="${item.id}">Preparar campanha pausada</button><button class="btn secondary" data-generate-presell="${item.id}">Gerar presell (rascunho)</button><button class="btn danger" data-delete="opportunities:${item.id}">Excluir</button></div>
      </article>`;
    }).join("");
  return `
    <p class="eyebrow">OPORTUNIDADES</p><h1>Ofertas de afiliados</h1>
    <p class="muted">Cadastre somente dados verificados. A pontuação mede completude das evidências e autorização; ela não promete vendas.</p>
    <form class="panel" id="opportunityForm" style="margin-top:18px">
      <h2>Nova oportunidade</h2>
      <label>Nome da oferta<input name="name" required></label>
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
      <label>Observações<textarea name="notes" placeholder="Regras de marca, direct linking, presell, países e riscos."></textarea></label>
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
      <div class="toolbar"><button class="btn secondary" type="button" id="adsStatusButton">Verificar status no backend</button></div>
      <p id="adsStatusResult" class="muted small"></p>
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

const views = { executive: renderExecutive, hunter: renderHunter, opportunities: renderOpportunities, campaigns: renderCampaigns, presell: renderPresell, reports: renderReports, flook: renderFlook };

function render() {
  const route = currentRoute();
  document.getElementById("app").innerHTML = views[route]();
  document.querySelectorAll("[data-route]").forEach((button) => button.classList.toggle("active", button.dataset.route === route));
  document.getElementById("connectionStatus").textContent = apiStatusConfigured ? "FLOOK INTEGRADO · API CONFIGURADA" : "FLOOK INTEGRADO · API NÃO CONECTADA — VERIFICAR STATUS";
  refreshApiStatus();
  bindViewEvents();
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

  document.getElementById("calculatorForm")?.addEventListener("submit",e=>{e.preventDefault();const d=formData(e.target);const commission=Number(d.commission),conv=Number(d.conversion)/100,margin=Number(d.margin)/100;const cpa=commission*(1-margin);const cpc=cpa*conv;const sales=Number(d.budget)&&commission?Number(d.budget)/commission:0;document.getElementById("calculatorResult").textContent=`CPA máximo: US$ ${cpa.toFixed(2)} · CPC máximo: US$ ${cpc.toFixed(2)} · Ponto de equilíbrio do teste: ${sales.toFixed(2)} vendas.`;});
  document.getElementById("linkGuardForm")?.addEventListener("submit",async e=>{e.preventDefault();const url=formData(e.target).url;const out=document.getElementById("linkGuardResult");if(!url.startsWith("https://")){out.textContent="Alerta: URL sem HTTPS/SSL.";return;}out.textContent="Verificando...";try{const r=await fetchWithTimeout(`${state.settings.backendUrl}/api/link-guard`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({url})});const d=await r.json().catch(()=>({}));if(!r.ok){out.textContent="Backend Link Guard indisponível.";return;}const chain=Array.isArray(d.chain)?d.chain:[];out.textContent=`Status ${d.status ?? "—"} · destino final ${d.finalUrl || url} · ${chain.length} etapa(s). ${d.warning || ""}`.trim();}catch(error){out.textContent=fetchErrorMessage(error,"Não foi possível confirmar disponibilidade pelo backend.");}});
  const huntForm = document.getElementById("huntForm");
  huntForm?.addEventListener("submit", (event) => { event.preventDefault(); addRecord("hunts", formData(huntForm), "Investigação do Global Hunter salva."); });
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
  opportunityForm?.addEventListener("submit", (event) => { event.preventDefault(); const data = formData(opportunityForm); data.isMainFocus = Boolean(data.isMainFocus); if (data.isMainFocus) state.opportunities.forEach((item) => { item.isMainFocus = false; }); addRecord("opportunities", data, "Oportunidade salva."); });
  document.querySelectorAll("[data-create-campaign]").forEach((button) => button.addEventListener("click", () => {
    const opportunity = state.opportunities.find((item) => item.id === button.dataset.createCampaign);
    if (!opportunity) return;
    addRecord("campaigns", { name: `${opportunity.name} — Search Paused`, opportunityId: opportunity.id, market: opportunity.market, dailyBudget: "", destination: "", keywords: "", negatives: "", ads: "", notes: "Estrutura inicial para revisão humana.", status: "PAUSADA", humanApproved: false }, "Campanha pausada preparada.");
    go("campaigns");
  }));

  // Validação no cliente ANTES de pedir a chave da API: orçamento>0, URL HTTPS,
  // keywords, 3–15 títulos (≤30 caracteres) e 2–4 descrições (≤90 caracteres).
  function validateCampaignLocal(item) {
    const errors = [];
    const lines = (value) => String(value || "").split(/\n|,/).map((entry) => entry.trim()).filter(Boolean);
    if (!(Number(item.dailyBudget) > 0)) errors.push("orçamento precisa ser maior que zero");
    if (Number(item.dailyBudget) > testBudgetCap()) errors.push(`orçamento de teste acima do teto de US$ ${testBudgetCap()}/dia`);
    if (!/^https:\/\//.test(item.destination || "")) errors.push("destino precisa ser uma URL HTTPS");
    if (!lines(item.keywords).length) errors.push("informe ao menos uma palavra-chave");
    const headlines = lines(item.headlines);
    if (headlines.length < 3 || headlines.length > 15) errors.push("títulos: de 3 a 15");
    if (headlines.some((h) => h.length > 30)) errors.push("título acima de 30 caracteres");
    const descriptions = lines(item.descriptions);
    if (descriptions.length < 2 || descriptions.length > 4) errors.push("descrições: de 2 a 4");
    if (descriptions.some((d) => d.length > 90)) errors.push("descrição acima de 90 caracteres");
    return errors;
  }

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
  campaignForm?.addEventListener("submit", (event) => { event.preventDefault(); const data = formData(campaignForm); if (Number(data.dailyBudget) > testBudgetCap()) { toast(`Orçamento acima do teto de teste (US$ ${testBudgetCap()}/dia). Ajuste antes de salvar.`); return; } addRecord("campaigns", { ...data, status: "PAUSADA", humanApproved: false }, "Campanha salva como pausada."); });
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
