# Agenda pública

A pasta `booking/` é uma página estática independente, publicada na Vercel. O administrativo continua no Railway. A página não usa autenticação, não salva clientes/agendamentos e não reserva horários.

O procedimento é único por solicitação. Nome, preço, duração, telefone e logo acompanham o cadastro do studio. O botão consulta novamente a API e abre uma mensagem no WhatsApp, enviada manualmente pela cliente.

## Disponibilidade e privacidade

`GET /api/public/booking` usa somente a chave publishable no servidor e a projeção `nail_public_booking()`. Retorna o nome e contato público do negócio, os procedimentos ativos e seus horários livres. Não retorna clientes, pagamentos, IDs de contas, atendimentos ocupados, descrições ou títulos de compromissos pessoais.

O banco aplica o intervalo de hoje até hoje + 30 dias inclusive, no fuso `America/Sao_Paulo`, e exclui inícios passados. Cada duração deve caber até meia-noite sem conflito com atendimentos ativos e compromissos pessoais registrados (manuais e importados). Um atendimento ativo sem horário conhecido bloqueia conservadoramente esse dia. Agendamentos cancelados, ausentes ou excluídos não ocupam horário. Apenas inícios definidos em Disponibilidade são publicados.

`GET /api/public/booking?procedure=<id>&date=AAAA-MM-DD&time=HH:MM` confere os dados atuais e retorna somente o link `wa.me`. Entradas inválidas retornam 400; horário indisponível, 409. Nenhuma dessas consultas escreve dados. A conferência não bloqueia o horário; o atendimento só existe após o registro da nail no admin.

As respostas não são armazenadas em cache. A página atualiza ao voltar à tela após 30 segundos, a cada minuto enquanto visível, pelo botão Atualizar horários e antes de abrir o WhatsApp. Falhas deixam a solicitação desabilitada até uma nova consulta bem-sucedida. Os compromissos do Google são os já importados pelo fluxo existente do administrativo.

## Publicação

Aplicar a migração `202611300014_public_booking.sql` antes de publicar a API no Railway. Publicar apenas a pasta `booking/` na Vercel como projeto estático, sem framework ou variáveis privadas. Não enviar `.env.local` nem arquivos do administrativo para o projeto público. A origem da API está em `booking/app.js` e nas regras de segurança de `booking/vercel.json`.

O projeto Vercel chama-se `ldalla-nail-agenda`. A URL definitiva deve ser conferida no resultado do deploy. Alterações futuras da página são publicadas a partir da pasta `booking/`; a API continua no deploy existente do Railway.

Validação: `npm test` (77 testes, incluindo a projeção pública, isolamento, datas, durações, conflitos e ausência de reservas) e `npm run build`.
