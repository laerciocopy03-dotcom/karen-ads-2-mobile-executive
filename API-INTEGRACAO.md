# Integração KAREN ↔ Flook e backend original

A ponte com o Flook está ativa no PWA: a KAREN gera tarefas `karen-flook-task-v1`, o usuário compartilha pelo Android e depois importa resultados `karen-flook-result-v1`. Nenhum dado é enviado automaticamente. O backend original ainda não está conectado.

## Resultado esperado do Flook
```json
{
  "schema": "karen-flook-result-v1",
  "title": "Título do resultado",
  "summary": "Resumo verificável",
  "nextSteps": ["Próximo passo"],
  "hunts": [],
  "opportunities": [],
  "campaigns": [],
  "presells": []
}
```
Campanhas importadas são forçadas para `PAUSADA` e sem aprovação humana automática.

## Princípios
- A API deve rodar em HTTPS.
- Chaves e segredos ficam somente no servidor.
- O navegador nunca recebe token do Google Ads nem chave privada.
- Campanhas nascem e permanecem pausadas até aprovação humana explícita fora do fluxo automático.
- Toda escrita deve exigir autenticação e registrar auditoria.

## Endpoints mínimos sugeridos
- `GET /health` — estado da API.
- `GET /api/opportunities` — listar oportunidades.
- `POST /api/opportunities` — criar oportunidade.
- `GET /api/campaigns` — listar campanhas preparadas/pausadas.
- `POST /api/campaigns` — criar campanha pausada.
- `GET /api/presells` — listar presells.
- `POST /api/presells` — criar presell.
- `GET /api/reports/summary` — resumo calculado pelo backend.

## Antes de conectar
1. Localizar e inventariar o projeto original `~/KAREN`.
2. Mapear banco, autenticação, endpoints e permissões existentes.
3. Criar ambiente de teste sem acesso a contas reais.
4. Definir CORS apenas para o domínio HTTPS do PWA.
5. Testar leitura antes de qualquer escrita.
6. Manter aprovação humana obrigatória para qualquer ação com gasto.
