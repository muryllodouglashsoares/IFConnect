// Utilitários de escape/sanitização para HTML montado por template string.

/** Escapa texto para uso em conteúdo OU em atributos (aspas simples e duplas). */
export function escH(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const SAFE_URL = /^(https:\/\/|data:image\/)[^"'<>\s]*$/;

/**
 * Só devolve URLs https/data:image sem caracteres que quebrem atributos.
 * Defesa em profundidade: as Security Rules já impõem o mesmo padrão na escrita.
 */
export function safeUrl(src) {
  const s = String(src == null ? '' : src);
  return SAFE_URL.test(s) ? s : '';
}

/**
 * Valor JavaScript (string) seguro para usar DENTRO de um atributo HTML de evento:
 *   onclick="fn(${escJs(valor)})"
 * Aplica JSON.stringify (escapa \ e ") e depois escape HTML (&quot; &#39; &lt; ...).
 * Usar escH() sozinho NÃO basta em contexto JS: o navegador decodifica &#39; antes de executar.
 */
export function escJs(s) {
  return escH(JSON.stringify(String(s == null ? '' : s)));
}
