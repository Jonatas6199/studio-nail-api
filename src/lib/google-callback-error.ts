export type CallbackStage='state'|'session'|'exchange'|'permissions'|'save';

// Only allow known codes into logs and redirects. Never serialize SDK errors:
// they may contain request bodies, client secrets or authorization codes.
export function callbackFailure(stage:CallbackStage,error:unknown):string {
  if(stage==='exchange'){
    const code=(error as {response?:{data?:{error?:unknown}}}|null)?.response?.data?.error;
    if(code==='invalid_client')return 'invalid_client';
    if(code==='invalid_grant')return 'invalid_grant';
    return 'exchange_failed';
  }
  return {state:'expired_flow',session:'session_expired',permissions:'missing_permissions',save:'save_failed'}[stage];
}
export function callbackErrorMessage(reason:string|null) {
  const messages:Record<string,string>={
    invalid_client:'O Google recusou as credenciais do aplicativo. Confira se o segredo configurado no Railway pertence ao cliente Studio Nail App.',
    invalid_grant:'A autorização do Google expirou ou já foi usada. Inicie uma nova conexão pelo botão abaixo.',
    expired_flow:'Esta tentativa de conexão expirou ou foi aberta em outro navegador. Inicie novamente pelo botão abaixo e conclua na mesma aba.',
    session_expired:'Entre novamente no ateliê e depois conecte o Google Agenda.',
    missing_permissions:'Permita a leitura dos eventos e da lista de calendários para concluir a conexão com o Google.',
    save_failed:'A autorização chegou, mas não foi possível salvar a conexão. Tente novamente.',
    exchange_failed:'Não foi possível concluir a autorização com o Google. Tente uma nova conexão.',
  };
  return reason&&Object.hasOwn(messages,reason)?messages[reason]:'Não foi possível conectar. Tente novamente pelo botão abaixo.';
}
