// Tradução de erros do Firebase para mensagens amigáveis em pt-BR.

export function isPermissionDenied(e) {
  return !!e && (e.code === 'PERMISSION_DENIED' || /permission[_ ]denied/i.test(String(e.message || '')));
}

export function friendlyError(e, fallback = 'Não foi possível concluir a operação.') {
  if (!e) return fallback;
  if (e.name === 'ValidationError') return e.message;
  if (isPermissionDenied(e)) {
    return 'Operação não permitida (permissão negada pelo servidor). Se acha que é um erro, faça login novamente.';
  }
  if (e.code === 'auth/too-many-requests') return 'Muitas tentativas. Aguarde alguns minutos.';
  if (e.code === 'auth/requires-recent-login') return 'Por segurança, faça login novamente e repita a ação.';
  if (e.code === 'auth/network-request-failed' || /network/i.test(String(e.message || ''))) {
    return 'Sem conexão com o servidor. Verifique sua rede.';
  }
  return fallback;
}
