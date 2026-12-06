# KAREN ADS 2.0 — Mobile Executive

Aplicativo web móvel (PWA) em português, com identidade visual escura e detalhes em teal.

## O que foi construído
- **Executive:** resumo calculado somente a partir dos registros locais.
- **Global Hunter:** cadastro de investigações internacionais por mercado e fonte.
- **Oportunidades:** cadastro e análise de ofertas, comissão, EPC informado, evidências e autorização de tráfego pago.
- **Campanhas:** preparação de estruturas Google Ads sempre pausadas, sem botão de ativação.
- **Presell:** registro de páginas, disclosure e verificação de links.
- **Relatórios:** histórico local, exportação/importação JSON e configuração da futura API.
- **Flook:** ponte KAREN ↔ Flook para criar tarefas, compartilhar com o Flook pelo Android e importar resultados em JSON.
- **PWA:** manifesto, ícones 192/512, service worker e cache offline.

## Dados e segurança
- Nenhum dado fictício é apresentado como resultado real.
- Os registros ficam no `localStorage` do navegador do aparelho.
- Faça backup pelo módulo Relatórios antes de trocar de aparelho ou limpar o navegador.
- Não cole senhas, tokens ou chaves privadas no aplicativo.
- Nenhuma campanha é publicada ou ativada.
- Nenhum gasto é realizado.
- Nenhuma conta Google Ads é alterada.

## Publicação e instalação no Android
Publique todos os arquivos desta pasta em um endereço HTTPS. Depois:
1. Abra o endereço no Chrome Android.
2. Toque em **Instalar aplicativo**, se o botão estiver disponível; ou
3. Use o menu **⋮ > Instalar app** / **Adicionar à tela inicial**.

## Integração com o Flook
Na aba **Flook**, crie uma tarefa e use **Enviar ao Flook**. O Android abre o compartilhamento para você escolher a conversa; nada é enviado automaticamente. Quando o Flook devolver um arquivo `karen-flook-result-v1`, importe-o na mesma aba. Campanhas importadas entram sempre pausadas.

O backend original ainda não está conectado. Veja `API-INTEGRACAO.md` para o contrato da ponte e da futura API. A tela Relatórios permite salvar a URL HTTPS da futura API e testar `GET /health`, sem sincronizar dados.
