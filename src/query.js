const ID = /^(?:tt\d{5,10}|[1-9]\d{0,8})$/;
const NUMBER = /^\d{1,4}$/;

/** Cosa si cerca: un film oppure un episodio, con ID IMDb o TMDB. */
export class Query {
  /** @returns {Query|null} null se i dati non sono validi */
  static create(type, id, season, episode) {
    if (!ID.test(id)) return null;
    if (type === 'movie') return season === undefined ? new Query('movie', id) : null;
    return type === 'tv' && NUMBER.test(season) && NUMBER.test(episode) ? new Query('tv', id, Number(season), Number(episode)) : null;
  }

  /** Dall'identificativo degli addon: tt1375666, tmdb:27205, tt0903747:1:2, tmdb:1396:1:2. */
  static fromAddon(type, text) {
    const [id, ...numbers] = text.replace(/^tmdb:/, '').split(':');
    return numbers.length > 2 ? null : Query.create(type === 'series' ? 'tv' : type, id, ...numbers);
  }

  constructor(type, id, season, episode) {
    Object.assign(this, { type, id, season, episode });
    this.isTv = type === 'tv';
    this.path = this.isTv ? `tv/${id}/${season}/${episode}` : `movie/${id}`;
    Object.freeze(this);
  }
}
