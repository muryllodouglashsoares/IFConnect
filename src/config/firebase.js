// ══════════════════════════════════════════════════════════════
// CONFIGURAÇÃO DO FIREBASE (cliente)
//
// Estes valores NÃO são segredos: o Firebase os entrega a qualquer navegador.
// A proteção real vem de (1) Security Rules do Realtime Database,
// (2) restrição de domínios autorizados no Authentication,
// (3) restrição por HTTP referrer da API key no Google Cloud Console e
// (4) App Check (opcional). Veja docs/SECURITY.md §9.
//
// NUNCA coloque aqui chaves de conta de serviço (Admin SDK).
// ══════════════════════════════════════════════════════════════
export const FIREBASE_CONFIG = {
  apiKey:            'SUA_API_KEY',
  authDomain:        'SEU_PROJECT_ID.firebaseapp.com',
  databaseURL:       'https://SEU_PROJECT_ID-default-rtdb.firebaseio.com',
  projectId:         'SEU_PROJECT_ID',
  storageBucket:     'SEU_PROJECT_ID.firebasestorage.app',
  messagingSenderId: 'SEU_MESSAGING_SENDER_ID',
  appId:             'SEU_APP_ID',
};

/**
 * App Check (reCAPTCHA v3) — opcional, recomendado em produção.
 * Preencha com a *site key* do reCAPTCHA v3 registrada no Console → App Check.
 * Vazio = App Check desativado.
 */
export const APP_CHECK_SITE_KEY = '';

export const FIREBASE_SDK_VERSION = '9.23.0';
