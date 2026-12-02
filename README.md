# Nail Studio · Letícia Dalla

Gestão de agenda para uma nail designer, com Next.js, React, TypeScript e Supabase.

Login real por e-mail e senha, sessão protegida, persistência no Supabase e publicação no Railway.

Aplicação publicada: https://studio-nail-api-production.up.railway.app

A integração atual importa compromissos pessoais do Google Agenda, somente para leitura, após a usuária conectar a conta e selecionar os calendários. A sincronização de atendimentos nos dois sentidos permanece fora desta etapa.

## Executar

Requer Node.js 22 LTS ou superior.

```sh
npm install
# Configure .env.local usando .env.example como referência.
npm run dev
```

Abra http://127.0.0.1:3335. Sem sessão, a aplicação abre o login. Somente a conta vinculada a `nail_accounts` tem acesso aos dados. Não há cadastro público no aplicativo.

A senha é definida pela própria profissional no Supabase; não fica em código nem em arquivos do projeto. `.env.local` é ignorado pelo Git e contém a configuração local. O aplicativo usa a chave Publishable/anon para autenticação e acesso com a sessão da usuária. A senha administrativa do banco é usada somente pelos scripts de preparação, não pelas rotas do aplicativo.

## Funcionalidades

- Agenda diária e semanal, navegação entre datas e filtro por situação.
- Agendamentos com vários procedimentos e preço/duração personalizados.
- Confirmação de sobreposição e preservação do histórico de preços.
- Clientes com ficha, observações e histórico.
- Procedimentos com preço, duração e arquivamento.
- Disponibilidade por semana, vários dias de uma vez, ajuste por dia e cópia da semana anterior.
- Sinais e pagamentos manuais, saldo pendente e despesas por categoria.
- Relatório de caixa por período; cada recebimento é contado uma vez.
- Exportação real `.xlsx`, com seis abas e todos os dados da conta.
- Login, saída da conta e fluxos de recuperação/redefinição de senha.

Na conta real, os dados não são guardados em `localStorage`. Ela começa vazia, sem importar os exemplos da etapa 1. Os cadastros só aparecem como salvos depois da confirmação do Supabase. Em caso de revisão desatualizada, os dados atuais são carregados e o formulário é preservado para revisão e nova tentativa; conflitos que invalidam a operação continuam exigindo reabertura. Formulários abertos não recebem atualizações automáticas por cima do rascunho.

Valores financeiros usam centavos inteiros; datas e horários da agenda seguem Brasília.

## Preparar outro ambiente

As instruções completas estão em [docs/SUPABASE.md](docs/SUPABASE.md).

```sh
npm run db:inspect
npm run db:migrate
npm run db:provision
npm run db:verify
```

Os scripts verificam o certificado do Supabase. A migração cria somente tabelas com prefixo `nail_` e um histórico privado de migrações. As tabelas da aplicação anterior permanecem separadas. O script de verificação faz uma gravação temporária e a reverte com `ROLLBACK`.

## Segurança e gravações

O acesso é conferido no servidor e no banco. As treze tabelas públicas do aplicativo têm RLS. As tabelas do aplicativo não aceitam gravações diretas de clientes autenticados; as funções de banco autorizam a conta e executam transações completas.

Cada alteração usa uma revisão esperada e um identificador de operação. O banco bloqueia alterações concorrentes, sobrepagamentos, referências entre contas e repetições de uma mesma operação. O histórico dos procedimentos é copiado pelo banco, e não confiado ao navegador.

As sessões usam cookies `HttpOnly`, com `SameSite=Lax` e `Secure` em produção. Respostas privadas não são armazenadas em cache. A chave `service_role` não é necessária e é rejeitada na configuração do aplicativo.

## Verificar

```sh
npm test
npm run typecheck
npm run build
node scripts/check-public-access.mjs
```

Há 86 testes de validação, isolamento, confirmação de conflitos, transações, valores e controle de revisão, executados em PostgreSQL isolado com PGlite. No Supabase real, foram verificadas as treze tabelas protegidas, a negação de acesso anônimo, o isolamento de contas e uma gravação revertida. O login real foi realizado pela usuária, e o salvamento autenticado pela interface foi conferido após recarregar a página.

O fluxo de envio de e-mail de recuperação está implementado, mas o recebimento real da mensagem depende das URLs permitidas e do serviço de e-mail configurado no Supabase. Nenhum e-mail de teste foi enviado automaticamente.

## Demonstração da etapa 1

Somente em desenvolvimento, `http://127.0.0.1:3335/demo` abre a interface com dados fictícios locais, separada da conta real. A rota não está disponível em produção. O reset da demonstração altera apenas os dados desse modo.

## Publicação e próximos passos

O repositório `Jonatas6199/studio-nail-api` publica somente este projeto no serviço novo `studio-nail-api` do Railway. A API anterior permanece no projeto separado. A aplicação usa uma imagem standalone e não precisa da conexão administrativa do PostgreSQL em produção.

Ver [docs/RAILWAY.md](docs/RAILWAY.md) para configuração, verificações e cuidados com o orçamento compartilhado.

Para uma próxima etapa, após nova autorização: Google Agenda nos dois sentidos, revisão de alterações e exclusões externas e validação completa da integração. O recebimento real dos e-mails de recuperação continua dependendo da configuração de envio do Supabase.

## WhatsApp e lembretes

Confirmações e lembretes com prévia editável e abertura manual do WhatsApp, endereço do studio, sinal e saldo. Pendências na agenda a partir das 07h por padrão, com horário configurável, um dia antes, com marcação manual de envio. Notificações opcionais no iPhone após instalar na Tela de Início e permitir os avisos. Consulte [docs/WHATSAPP.md](docs/WHATSAPP.md) para uso, operação e limites. Não usa API paga de mensagens.

## Cancelamento, correções e histórico importado

O botão Cancelar agendamento pede confirmação e preserva os recebimentos. O lápis em Recebimentos corrige o sinal ou outro pagamento sem duplicar entradas. Histórico sem preço ou horário usa indicações explícitas, com procedimentos editáveis e avisos de sobreposição. Consulte [docs/IMPORTACAO.md](docs/IMPORTACAO.md) para as regras e a operação da importação.

### Agenda e financeiro

A agenda oferece dia, semana e mês, criação em espaços vazios, exclusão de um início livre, ordenação cronológica única, destaques com nomes dos atendimentos conflitantes e pequenos cartões de intervalo. No Financeiro, o resumo mensal em ordem crescente conta atendimentos concluídos pela data do atendimento e recebimentos pela data do pagamento, incluindo sinais, com total histórico e filtro por ano. Os modelos do WhatsApp ficam na tela Mensagens. A migração `202611150007_calendar_messages.sql` salva os modelos por conta e passa a preparar os avisos às 09h de Brasília, um dia antes.

A visão semanal usa intervalos azuis compactos com apenas a duração e botões baixos de agendamento. A agenda mantém sua contagem junto ao título. Previsões, recebimentos e histórico mensal ficam no Financeiro, sem duplicar o indicador de recebimentos. Os indicadores seguem o período de datas selecionado; o resumo mensal possui seu próprio filtro de ano e total histórico.

## Acompanhamento de clientes e exclusões

Clientes mostra retornos a combinar a partir de 15 dias do último atendimento concluído, sem próximo agendamento. Um retorno futuro remove o aviso independentemente de sua data. Os acompanhamentos ficam reunidos em uma lista única, também no sino, e o ranking usa apenas atendimentos concluídos de clientes ativas. Esses novos avisos ficam no sistema; os avisos no celular continuam sendo os lembretes dos atendimentos.

A ficha mostra intervalos reais entre atendimentos concluídos: até 21 dias em verde, 22–25 em amarelo e 26 ou mais em vermelho. Ao criar ou editar um agendamento, os atendimentos vizinhos da mesma cliente geram um aviso não bloqueante quando o intervalo é menor que 20 dias, considerando qualquer procedimento.

Mensagens tem um terceiro modelo de convite de retorno. O envio segue manual pelo WhatsApp, com cópia e marcação “Já enviei”. A marcação se refere ao último atendimento concluído e não é desfeita apenas pela passagem dos dias.

O botão Concluir e a opção Concluído abrem o mesmo fluxo: pagamento total, parcial ou posterior. Conclusão e eventual pagamento são gravados na mesma transação, com controle de revisão e de repetição.

Excluir agendamento faz exclusão lógica: sai da agenda, da ficha, das contagens e dos lembretes. Se houver dinheiro recebido, é necessário confirmar a devolução manual integral, com data entre o último recebimento e hoje e sua forma. A entrada original é preservada, a devolução entra na sua própria data no Financeiro, e o saldo desconta despesas e devoluções. O Excel inclui uma aba Devoluções.

Excluir uma cliente oculta o cadastro e exige revisar seus agendamentos futuros e as respectivas devoluções. Os agendamentos passados e os movimentos financeiros são preservados. A operação inteira é revertida se uma devolução faltar ou a lista de agendamentos tiver mudado. A migração adicional é `202611180008_client_followup.sql`.

A lista principal de clientes usa paginação de 10, 20, 30, 50 ou 100 cadastros, com busca sobre todas as clientes, retorno à primeira página ao buscar ou alterar o tamanho e ajuste da página após exclusões. A lista unificada Retornos a combinar não repete clientes e oferece a mensagem de retorno em cada card. O tempo sem atendimento usa azul até 20 dias, amarelo de 21 a 25 e vermelho a partir de 26. As cores da linha do tempo entre atendimentos continuam com seus limites próprios.


## Retornos com intervalo longo

Além dos retornos a combinar (sem próximo horário), Clientes e o sino exibem uma segunda lista visualmente distinta para clientes cujo próximo atendimento ultrapassa o limite configurado desde o último concluído (padrão: mais de 25 dias). Compara-se apenas o último concluído ao primeiro agendamento futuro; intervalos entre agendamentos futuros aparecem na ficha, sem gerar essa lista.

Mensagens possui modelos de confirmação, lembrete, pós-atendimento, cancelamento, sem retorno marcado e intervalo longo. O novo convite sugere um atendimento adicional entre as datas, com prévia editável, link manual do WhatsApp, cópia e marcação de envio independente. O comprovante manual perde validade se a cliente, o último realizado ou o próximo horário mudar. A migração `202611190009_long_intervals.sql` adiciona esse tipo de mensagem sem alterar recebimentos ou agendamentos.

A ficha reúne futuros e realizados sob o título Agendamentos, em uma linha do tempo contínua. Os futuros continuam amarelos. Os intervalos ficam entre os cartões correspondentes, inclusive na ligação do próximo agendamento ao último realizado, e mostram apenas a quantidade de dias. Registros cancelados, faltas e agendamentos passados pendentes ficam em Outros registros.

O limite de intervalo longo pode ser ajustado em Configurações > Retorno das clientes, entre 1 e 365 dias. A lista inclui intervalos estritamente maiores que o limite (25 dias → alerta a partir de 26), e o banco usa a mesma regra para validar a marcação manual da mensagem. A migração `202611190010_retention_interval.sql` define o padrão 25 para as contas existentes e preserva o prazo de ausência; salvamentos antigos sem o novo campo mantêm o limite atual.


## Pós-atendimento, cancelamento, adicionais e avisos arquivados

Mensagens oferece seis modelos, incluindo os cuidados após o atendimento com o texto fornecido pela profissional e o aviso de cancelamento. Ao concluir ou confirmar o cancelamento, abre-se a prévia editável. Envio, cópia e marcação continuam manuais; os mesmos botões permanecem disponíveis no atendimento. O pós-atendimento e o cancelamento não exigem endereço do studio nem horário conhecido para abrir o WhatsApp.

A conclusão sempre mostra uma revisão, inclusive quando o procedimento já está pago. A opção Adicional permite informar valor e descrição de um serviço extra, somando-o ao preço do procedimento. Preço final, discriminação e eventual recebimento são salvos juntos. É possível concluir sem receber agora ou registrar um pagamento parcial. Ao reabrir um atendimento, o valor adicional existente é preservado e substituído na próxima conclusão, sem somá-lo duas vezes. Preços ainda indefinidos precisam ser ajustados antes de incluir adicionais.

Os recebimentos liquidam primeiro o procedimento e depois o adicional. A discriminação é recalculada após correções, aparece nos recebimentos e no Financeiro e é exportada para Excel. Devoluções de exclusões abrangem o total recebido, incluindo adicionais. A migração é `202611190011_lifecycle_messages.sql`.

Nos dois tipos de retorno, Já enviei arquiva somente o aviso correspondente. Arquivadas permite ver a mensagem ou desarquivar; as fichas continuam ativas. Apenas avisos válidos para o contexto atual são arquivados: um novo último atendimento, mudanças de contato ou de próximo horário podem gerar uma nova pendência. O sino conta somente pendências e os lembretes dos agendamentos.


## Compromissos pessoais, sinais e atualização entre dispositivos

A migração `202611190012_personal_calendar.sql` adiciona compromissos pessoais manuais e importados, horário de notificação por conta (padrão 07:00, um dia antes) e leitura leve de revisão. Os compromissos aparecem em laranja nas três visões e participam dos avisos de sobreposição no navegador e no banco. Períodos ocupados não são oferecidos como horários livres nem como intervalos livres. Compromissos de dia inteiro usam término exclusivo e podem abranger mais de um dia.

Configurações > Compromissos do Google oferece conexão OAuth com PKCE, estado cifrado vinculado à conta e escolha de até dez calendários. Use o cliente Web e a URI `https://studio-nail-api-production.up.railway.app/api/google/callback`. Variáveis privadas necessárias: `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET`. Ative a Google Calendar API e inclua a conta como usuária de teste se o consentimento estiver em teste. Os escopos são `calendar.events.readonly` e `calendar.calendarlist.readonly`. Não há publicação de compromissos manuais nem alteração de eventos no Google.

A importação usa um retrato completo limitado aos últimos 365 dias e próximos 730 dias, expandindo recorrências, removendo importações que desaparecerem e preservando identificadores locais. Eventos cancelados e marcados como livres não bloqueiam a agenda. São importados somente título, horários, indicação de dia inteiro, nome do calendário e link do evento. A conferência ocorre a cada cinco minutos com o aplicativo visível, ao voltar à tela, antes de abrir um novo agendamento e pelo botão Atualizar compromissos. Uma trava por conta evita importações simultâneas; conferências manuais têm intervalo mínimo de dez segundos. Falhas preservam o último retrato e exibem aviso nas Configurações.

Os tokens do Google são cifrados no servidor com AES-256-GCM e guardados em uma tabela privada. A troca do segredo OAuth exige reconectar. A sessão Supabase continua somente em cookies HttpOnly; nenhum token Supabase é exposto ao JavaScript. Desconectar remove somente a conexão e as cópias locais dos eventos Google.

Novos sinais assumem a data do atendimento, inclusive na criação, recebimento parcial e conclusão; a data pode ser alterada. Correções de recebimentos existentes preservam a data já registrada. Para alinhar os sinais anteriores, `node scripts/align-deposits.mjs plan` mostra a contagem e impactos mensais; `apply` grava as datas antigas em auditoria privada e faz a correção transacional. O script recusa recebimentos cuja nova data seria posterior à devolução sem uma revisão explícita.

Ao cancelar um atendimento com horário conhecido, seu início retorna à disponibilidade, sem duplicar outros inícios. Aplicar à semana e Copiar semana anterior preservam esses inícios enquanto continuarem na disponibilidade. Uma remoção explícita pela lixeira ou por Ajustar dia é respeitada nas próximas cópias. A migração `202611300016_restore_cancelled_availability.sql` recupera os inícios futuros cancelados ausentes e registra cada inclusão em auditoria privada, sem alterar atendimentos ou pagamentos. A agenda continua ocultando esse horário livre se outro atendimento ou compromisso pessoal ocupar o mesmo período.

A atualização entre dispositivos usa SSE autenticado na própria aplicação Railway: envia somente o número da revisão, agrupando notificações próximas. As conexões são encerradas quando a aba fica oculta, renovadas a cada cinco minutos e limitadas a vinte por conta. A confirmação de revisão usa ETag/304, buscando a ficha completa apenas quando há mudança. Se o canal estiver indisponível, há conferência a cada minuto; em funcionamento, a conferência de segurança é a cada cinco minutos. Formulários abertos não são sobrescritos. Esse canal pressupõe a réplica única atual; antes de escalar para várias réplicas será necessário um canal compartilhado.

O seletor de datas dos formulários de atendimento usa DayPicker em português, com digitação e navegação de mês/ano em Android e computadores. O iPhone/iPad mantém o seletor nativo. Os compromissos pessoais reutilizam o componente.


## Identidade Nail Studio

O sistema usa o nome Nail Studio e a marca LD da Letícia Dalla. O logo original fica em `public/brand/logo.png`; o menu, o login, a recuperação de senha e as telas de preparação reutilizam os componentes de marca. Favicon, ícones do aplicativo instalado e notificações usam LD em dourado, com URLs versionadas para renovação do cache.

Configurações > Identidade do studio permite pré-visualizar e substituir o logo do menu e do login, ou restaurar o original. Aceita PNG, JPEG e WebP estáticos de até 4 MB; o servidor limita a resolução de entrada, normaliza para PNG de até 512 × 512 e remove metadados. A imagem normalizada fica no banco existente, em `nail_private.branding`, sem novo serviço de armazenamento. A imagem de marca é pública para aparecer antes do login; informações da conta, clientes e agenda continuam privadas. Somente a primeira conta provisionada e ativa do sistema pode alterar a marca global. A migração é `202611190013_studio_branding.sql`.

A consulta pública retorna apenas o PNG, com ETag e cache curto em memória. Alterações exigem sessão e origem válida; notificam os outros dispositivos pelo canal existente, e o retorno à tela também renova o logo. A demonstração salva seu logo somente no navegador e não altera a conta real. Os modelos de mensagens mostram `{studio}` no editor e preservam o campo interno antigo para manter compatibilidade com modelos já cadastrados.

O Resumo mensal do Financeiro mostra Concluídos como realizados/total marcado (agendados e concluídos, sem cancelamentos/faltas). A coluna Clientes conta IDs únicos atendidos/IDs únicos com horário marcado. No total do histórico ou do ano selecionado, as clientes são deduplicadas em todo o período, em vez de somar as contagens mensais. Meses com somente agendamentos futuros também aparecem. Recebimentos e devoluções continuam seguindo suas datas financeiras.
