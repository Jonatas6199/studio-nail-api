# Agenda pública

A pasta `booking/` é uma página estática independente, publicada na Vercel em https://ldalla-nail-agenda.vercel.app. O administrativo continua no Railway em https://studio-nail-api-production.up.railway.app. A página não usa autenticação, não salva clientes/agendamentos e não reserva horários.

A cliente escolhe apenas dia e horário. O procedimento, preço e duração são combinados na conversa do WhatsApp. Telefone e logo acompanham o cadastro do studio. O botão consulta novamente a API e abre uma mensagem com data e hora, enviada manualmente pela cliente.

## Disponibilidade e privacidade

`GET /api/public/booking` usa somente a chave publishable no servidor e a projeção `nail_public_times()`. Retorna o nome e contato público do negócio, os horários de início livres. Não retorna clientes, pagamentos, IDs de contas, atendimentos ocupados, descrições ou títulos de compromissos pessoais.

O banco aplica o intervalo de hoje até hoje + 30 dias inclusive, no fuso `America/Sao_Paulo`, e exclui inícios passados. São ocultados os inícios que caem dentro de atendimentos ativos e compromissos pessoais registrados (manuais e importados). Não se presume uma duração para a solicitação; a nail confirma se o procedimento cabe no intervalo durante a conversa. Um atendimento ativo sem horário conhecido bloqueia conservadoramente esse dia. Agendamentos cancelados, ausentes ou excluídos não ocupam horário. Apenas inícios definidos em Disponibilidade são publicados.

`GET /api/public/booking?date=AAAA-MM-DD&time=HH:MM` confere os dados atuais e retorna somente o link `wa.me`. Entradas inválidas retornam 400; horário indisponível, 409. Nenhuma dessas consultas escreve dados. A conferência não bloqueia o horário; o atendimento só existe após o registro da nail no admin.

As respostas não são armazenadas em cache. A página atualiza ao voltar à tela após 30 segundos, a cada minuto enquanto visível, pelo botão Atualizar horários e antes de abrir o WhatsApp. Falhas deixam a solicitação desabilitada até uma nova consulta bem-sucedida. Os compromissos do Google são os já importados pelo fluxo existente do administrativo.

## Publicação

Aplicar as migrações `202611300014_public_booking.sql` e `202611300015_public_times.sql` antes de publicar a API no Railway. Publicar apenas a pasta `booking/` na Vercel como projeto estático, sem framework ou variáveis privadas. Não enviar `.env.local` nem arquivos do administrativo para o projeto público. A origem da API está em `booking/app.js` e nas regras de segurança de `booking/vercel.json`.

O projeto Vercel chama-se `ldalla-nail-agenda`, na conta `jonatas-projects-bad872a5`. Para alterações futuras, executar dentro da pasta `booking/`: `vercel deploy --prod --yes --project ldalla-nail-agenda`. A URL de produção é https://ldalla-nail-agenda.vercel.app. Somente os arquivos da página são enviados. A API continua no deploy existente do Railway. A página pública não precisa de chave ou segredo da Vercel/Supabase.

Validação: `npm test` (77 testes, incluindo a projeção pública, isolamento, datas, inícios livres, conflitos e ausência de reservas) e `npm run build`.

Conferido em produção: página anônima e consulta pública 200, link `wa.me` 200, horário adulterado 409, solicitação incompleta 400, áreas privadas de agenda/Google/notificações 401. Conferidos o layout de 320 px e a abertura da mensagem no WhatsApp, sem enviar mensagem ou criar atendimento.
