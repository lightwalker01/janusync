import { say, TextError } from './lib/i18n.js';

/** Impostazione rifiutata: il messaggio è per chi la sta cambiando. */
export class SettingsError extends TextError {}

const V3_KEY = /^[0-9a-f]{32}$/i;
const V4_KEY = /^[\w-]+\.[\w-]+\.[\w-]+$/;
const HEADER_TEXT = /^[\x20-\x7e]+$/; // viaggiano in un'intestazione: niente a capo né caratteri speciali
const clean = (value) => (typeof value === 'string' ? value.trim() : '');

/** Indirizzo di EasyProxy: può essere anche in HTTP e nella rete di casa, perché lo sceglie l'utente. */
function address(value) {
  const url = URL.canParse(value) ? new URL(value) : {};
  if (!/^https?:$/.test(url.protocol) || url.username || url.search || url.hash) throw new SettingsError(say`enter a full address, like ${'http://easyproxy.home:7860'}`);
  return url.href.replace(/\/+$/, '');
}

/** Ogni credenziale: la variabile d'ambiente che la imposta dall'esterno, e come si controlla quella inserita dalla pagina. */
const KINDS = {
  easyproxy: {
    variable: 'JANUSYNC_EASYPROXY_URL',
    fromEnv({ JANUSYNC_EASYPROXY_URL: url, JANUSYNC_EASYPROXY_PASSWORD: password, JANUSYNC_EASYPROXY_INTERNAL_URL: internal }) {
      if (Boolean(url) !== Boolean(password)) throw new Error('EasyProxy needs both JANUSYNC_EASYPROXY_URL and JANUSYNC_EASYPROXY_PASSWORD');
      return url ? { url, internal: internal || url, password } : null;
    },
    read(values, saved) {
      const url = address(clean(values.url));
      const internal = clean(values.internal) ? address(clean(values.internal)) : url;
      const password = clean(values.password);
      if (password && !HEADER_TEXT.test(password)) throw new SettingsError(say`the password contains characters that are not allowed`);
      // La password salvata non deve poter finire a un altro indirizzo senza che chi lo cambia la conosca.
      if (!password && !saved) throw new SettingsError(say`enter the EasyProxy password`);
      if (!password && (saved.url !== url || saved.internal !== internal)) throw new SettingsError(say`the address changed: enter the password again`);
      return { url, internal, password: password || saved.password };
    },
  },
  tmdb: {
    variable: 'TMDB_API_KEY',
    fromEnv: ({ TMDB_API_KEY: key }) => key || null,
    read({ value }) {
      const key = clean(value);
      if (!V3_KEY.test(key) && !V4_KEY.test(key)) throw new SettingsError(say`this is not a TMDB key: it has 32 characters, letters from a to f and digits`);
      return key;
    },
  },
  altadefinizione: {
    variable: 'JANUSYNC_ADS_COOKIE',
    fromEnv: ({ JANUSYNC_ADS_COOKIE: cookie }) => cookie || null,
    read({ value }) {
      const cookie = clean(value).replace(/^cookie:\s*/i, '');
      if (!HEADER_TEXT.test(cookie) || !/^[^=;\s]+=/.test(cookie)) throw new SettingsError(say`enter the cookie as ${'name=value'}`);
      return cookie;
    },
  },
};

/** Credenziali: quelle nelle variabili d'ambiente valgono sempre più di quelle salvate, e non si salvano. */
export class Credentials {
  #outside;
  saved; // solo quelle inserite dalla pagina

  constructor(saved, env) {
    this.#outside = Object.fromEntries(Object.entries(KINDS).map(([id, { fromEnv }]) => [id, fromEnv(env)]));
    this.saved = saved;
  }

  /** Valori da non scrivere mai in un log, compreso il solo contenuto dei cookie. */
  secrets() {
    const cookie = this.get('altadefinizione');
    const parts = cookie?.split(/;\s*/).map((part) => part.slice(part.indexOf('=') + 1)) ?? [];
    return [this.get('easyproxy')?.password, this.get('tmdb'), cookie, ...parts].filter(Boolean);
  }

  get(id) { return this.#outside[id] ?? this.saved[id] ?? null; }

  /** Ciò che si può mostrare: mai una password, una chiave o un cookie. */
  summary() {
    return Object.entries(KINDS).map(([id, { variable }]) => {
      const value = this.get(id);
      return { id, set: Boolean(value), variable: this.#outside[id] ? variable : undefined, ...(value?.url && { url: value.url, internal: value.internal === value.url ? '' : value.internal }) };
    });
  }

  /** @returns {object} le credenziali da salvare dopo la modifica; senza `values` quella indicata si toglie */
  changed(id, values) {
    if (!Object.hasOwn(KINDS, id)) throw new SettingsError(say`invalid request`);
    if (this.#outside[id]) throw new SettingsError(say`Set outside JanuSync, with ${KINDS[id].variable}: change it there.`);
    const { [id]: current, ...others } = this.saved;
    return values ? { ...others, [id]: KINDS[id].read(values, current) } : others;
  }
}
