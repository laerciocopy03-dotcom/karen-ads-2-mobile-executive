const required = [
  "GOOGLE_ADS_CUSTOMER_ID",
  "GOOGLE_ADS_CLIENT_ID",
  "GOOGLE_ADS_CLIENT_SECRET",
  "GOOGLE_ADS_REFRESH_TOKEN"
];

function configStatus(env = process.env) {
  const missing = required.filter((key) => !env[key]);
  return {
    configured: missing.length === 0,
    missing,
    apiVersion: env.GOOGLE_ADS_API_VERSION || "v26",
    customerId: env.GOOGLE_ADS_CUSTOMER_ID || null,
    loginCustomerId: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID || null,
    developerTokenConfigured: Boolean(env.GOOGLE_ADS_DEVELOPER_TOKEN)
  };
}

function validateCampaign(input) {
  const errors = [];
  if (!input?.name) errors.push("name é obrigatório");
  if (!(Number(input?.dailyBudget) > 0)) errors.push("dailyBudget deve ser maior que zero");
  if (!Array.isArray(input?.keywords) || input.keywords.length === 0) errors.push("keywords é obrigatório");
  if (!Array.isArray(input?.headlines) || input.headlines.length < 3 || input.headlines.length > 15) errors.push("headlines deve ter de 3 a 15 itens");
  if (!Array.isArray(input?.descriptions) || input.descriptions.length < 2 || input.descriptions.length > 4) errors.push("descriptions deve ter de 2 a 4 itens");
  if (!input?.finalUrl || !/^https:\/\//.test(input.finalUrl)) errors.push("finalUrl HTTPS é obrigatória");
  if (input?.humanApproved !== true) errors.push("humanApproved precisa ser true");
  if (input?.confirmPaused !== true) errors.push("confirmPaused precisa ser true");
  for (const headline of input?.headlines || []) if (String(headline).length > 30) errors.push("headline acima de 30 caracteres");
  for (const description of input?.descriptions || []) if (String(description).length > 90) errors.push("description acima de 90 caracteres");
  return errors;
}

function buildMutateRequest(customerId, input) {
  const budget = `customers/${customerId}/campaignBudgets/-1`;
  const campaign = `customers/${customerId}/campaigns/-2`;
  const adGroup = `customers/${customerId}/adGroups/-3`;
  const operations = [
    { campaignBudgetOperation: { create: {
      resourceName: budget,
      name: `${input.name} Budget`,
      amountMicros: String(Math.round(Number(input.dailyBudget) * 1_000_000)),
      deliveryMethod: "STANDARD",
      explicitlyShared: false
    }}},
    { campaignOperation: { create: {
      resourceName: campaign,
      name: input.name,
      status: "PAUSED",
      advertisingChannelType: "SEARCH",
      campaignBudget: budget,
      targetSpend: {},
      networkSettings: {
        targetGoogleSearch: true,
        targetSearchNetwork: false,
        targetContentNetwork: false,
        targetPartnerSearchNetwork: false
      },
      geoTargetTypeSetting: {
        positiveGeoTargetType: "PRESENCE_OR_INTEREST",
        negativeGeoTargetType: "PRESENCE_OR_INTEREST"
      }
    }}},
    { adGroupOperation: { create: {
      resourceName: adGroup,
      name: input.adGroupName || "Search Exact Phrase",
      campaign,
      status: "PAUSED",
      type: "SEARCH_STANDARD"
    }}}
  ];

  for (const keyword of input.keywords) {
    const item = typeof keyword === "string" ? { text: keyword, matchType: "PHRASE" } : keyword;
    operations.push({ adGroupCriterionOperation: { create: {
      adGroup,
      status: "PAUSED",
      keyword: { text: item.text, matchType: item.matchType || "PHRASE" }
    }}});
  }
  for (const keyword of input.negativeKeywords || []) {
    const item = typeof keyword === "string" ? { text: keyword, matchType: "PHRASE" } : keyword;
    operations.push({ adGroupCriterionOperation: { create: {
      adGroup,
      negative: true,
      keyword: { text: item.text, matchType: item.matchType || "PHRASE" }
    }}});
  }
  operations.push({ adGroupAdOperation: { create: {
    adGroup,
    status: "PAUSED",
    ad: {
      finalUrls: [input.finalUrl],
      responsiveSearchAd: {
        headlines: input.headlines.map((text) => ({ text })),
        descriptions: input.descriptions.map((text) => ({ text })),
        ...(input.path1 ? { path1: input.path1 } : {}),
        ...(input.path2 ? { path2: input.path2 } : {})
      }
    }
  }}});
  return { mutateOperations: operations, partialFailure: false };
}

async function accessToken(env) {
  const body = new URLSearchParams({
    client_id: env.GOOGLE_ADS_CLIENT_ID,
    client_secret: env.GOOGLE_ADS_CLIENT_SECRET,
    refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN,
    grant_type: "refresh_token"
  });
  const response = await fetch("https://oauth2.googleapis.com/token", { method: "POST", body });
  const data = await response.json();
  if (!response.ok) throw new Error(`OAuth falhou (${response.status})`);
  return data.access_token;
}

async function createPausedCampaign(input, { validateOnly = false, env = process.env } = {}) {
  const status = configStatus(env);
  if (!status.configured) {
    const error = new Error("Integração Google Ads ainda não configurada");
    error.missing = status.missing;
    throw error;
  }
  const errors = validateCampaign(input);
  if (errors.length) {
    const error = new Error("Campanha inválida");
    error.details = errors;
    throw error;
  }
  const token = await accessToken(env);
  const version = env.GOOGLE_ADS_API_VERSION || "v26";
  const customerId = String(env.GOOGLE_ADS_CUSTOMER_ID).replaceAll("-", "");
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json"
  };
  if (env.GOOGLE_ADS_LOGIN_CUSTOMER_ID) headers["login-customer-id"] = String(env.GOOGLE_ADS_LOGIN_CUSTOMER_ID).replaceAll("-", "");
  if (env.GOOGLE_ADS_DEVELOPER_TOKEN) headers["developer-token"] = env.GOOGLE_ADS_DEVELOPER_TOKEN;
  const payload = buildMutateRequest(customerId, input);
  if (validateOnly) payload.validateOnly = true;
  const response = await fetch(`https://googleads.googleapis.com/${version}/customers/${customerId}/googleAds:mutate`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(`Google Ads API recusou a solicitação (${response.status})`);
    error.details = data;
    throw error;
  }
  return { validateOnly, status: "PAUSED", result: data };
}

import http from "node:http";

const port = Number(process.env.PORT || 8787);
const allowedOrigin = process.env.KAREN_ALLOWED_ORIGIN || "https://laerciocopy03-dotcom.github.io";

function send(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": allowedOrigin,
    "Access-Control-Allow-Headers": "Content-Type, X-Karen-Api-Key",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS"
  });
  res.end(JSON.stringify(data));
}
async function body(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}
function authorized(req) {
  return Boolean(process.env.KAREN_API_KEY) && req.headers["x-karen-api-key"] === process.env.KAREN_API_KEY;
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === "OPTIONS") return send(res, 204, {});
    if (req.method === "GET" && req.url === "/health") return send(res, 200, { ok: true, service: "karen-google-ads-api" });
    if (req.method === "GET" && req.url === "/api/google-ads/status") return send(res, 200, configStatus());
    if (req.method === "POST" && ["/api/google-ads/campaigns/validate", "/api/google-ads/campaigns/create-paused"].includes(req.url)) {
      if (!authorized(req)) return send(res, 401, { error: "Não autorizado" });
      const input = await body(req);
      const errors = validateCampaign(input);
      if (errors.length) return send(res, 422, { error: "Campanha inválida", details: errors });
      const validateOnly = req.url.endsWith("/validate");
      const result = await createPausedCampaign(input, { validateOnly });
      return send(res, 200, result);
    }
    return send(res, 404, { error: "Rota não encontrada" });
  } catch (error) {
    return send(res, error.missing ? 503 : 500, { error: error.message, missing: error.missing, details: error.details });
  }
});
server.listen(port, () => console.log(`KAREN API em http://localhost:${port}`));
