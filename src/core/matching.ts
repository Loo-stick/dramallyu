// Correspondance de titres.
//
// C'est LE point sensible d'un addon de dramas : les titres asiatiques circulent en
// plusieurs romanisations ("Squid Game" / "Ojingeo geim" / "Round Six"), avec des
// suffixes de saison heterogenes ("Season 2", "S2", "Class 1"), et une correspondance
// approximative sert le mauvais episode a l'utilisateur — ce qui est pire que de ne
// rien servir.
//
// Politique : la PRECISION avant le rappel. On prefere rendre zero resultat plutot
// qu'un mauvais.

const STOP_WORDS = new Set(['the', 'a', 'an', 'le', 'la', 'les', 'un', 'une', 'de', 'des', 'du']);

/**
 * Ecritures CONSERVEES par la tokenisation, en plus du latin.
 *
 * Les effacer serait absurde dans un addon de dramas asiatiques : c'est justement la
 * forme sous laquelle les titres originaux circulent. Un jeu de caracteres non retenu
 * ici ne disparait pas seulement, il DEGENERE — « 성판17: 남자들의 17가지 성적 판타지 »
 * se reduisait a « 1717 », un residu de chiffres qui matche n'importe quel titre
 * contenant « 17 ». C'est ce qui faisait choisir « 17 Again » a la place de
 * « Sex Plate 17 », et la clé TMDB de l'utilisateur — censee aider — declenchait le
 * defaut en fournissant le titre coreen.
 */
const ECRITURES =
  'a-z0-9' +
  '\\uac00-\\ud7af\\u1100-\\u11ff\\u3130-\\u318f' + // hangul (coreen)
  '\\u4e00-\\u9fff\\u3400-\\u4dbf' + //               han (chinois, kanji)
  '\\u3040-\\u309f\\u30a0-\\u30ff' + //               kana (japonais)
  '\\u0e00-\\u0e7f'; //                               thai

const NON_RETENU = new RegExp(`[^${ECRITURES}]+`, 'g');

/** "Squid Game: Season 2 (2024)" -> ["squid","game"] */
export function tokenize(title: string): string[] {
  return title
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\b(19|20)\d{2}\b/g, ' ')
    .replace(/\b(season|saison|s)\s*\d+\b/g, ' ')
    .replace(/\b(vf|vostfr|vost|vo|multi|french|truefrench)\b/g, ' ')
    .replace(NON_RETENU, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t.length > 0 && !STOP_WORDS.has(t));
}

/**
 * Cette forme de titre discrimine-t-elle quelque chose ?
 *
 * Un titre dont il ne reste que des chiffres ne designe plus une oeuvre : il matche
 * tout ce qui porte le meme nombre. C'est le filet pour les ecritures qu'on ne retient
 * pas ci-dessus (cyrillique, arabe, hebreu...) — elles degenerent de la meme façon, et
 * une forme sans pouvoir de discrimination doit sortir du jeu plutot que d'y voter.
 */
export function titreDiscriminant(title: string): boolean {
  return tokenize(title).some((t) => !/^\d+$/.test(t));
}

/**
 * Ecarte les formes degenerees, SAUF s'il ne reste plus rien.
 *
 * Le repli n'est pas une concession : sans lui, une oeuvre dont tous les titres connus
 * sont degeneres deviendrait introuvable, alors qu'un match faible reste preferable a
 * l'absence de recherche quand on n'a rien de mieux.
 */
export function formesUtiles(titles: string[]): string[] {
  const utiles = titles.filter(titreDiscriminant);
  return utiles.length > 0 ? utiles : titles;
}

/** Forme compacte, sans espaces : utile pour les comparaisons strictes. */
export function normalizeTitle(title: string): string {
  return tokenize(title).join('');
}

/**
 * Similarite par ensemble de jetons (Jaccard pondere par la couverture du plus court).
 * 1 = identique, 0 = disjoint.
 */
export function tokenSetScore(a: string, b: string): number {
  const ta = new Set(tokenize(a));
  const tb = new Set(tokenize(b));
  if (ta.size === 0 || tb.size === 0) return 0;
  let common = 0;
  for (const t of ta) if (tb.has(t)) common++;
  // On divise par le PLUS PETIT ensemble : "Squid Game" doit matcher fortement
  // "Squid Game Season 1", dont le titre porte des jetons en plus.
  return common / Math.min(ta.size, tb.size);
}

/** Numero de saison porte par un titre, quand il y en a un. */
export function seasonInTitle(title: string): number | null {
  const hay = title.toLowerCase();
  const m =
    hay.match(/\bsais?on\s*0*(\d{1,2})\b/) ||
    hay.match(/\bseason\s*0*(\d{1,2})\b/) ||
    hay.match(/\bs(\d{1,2})\b/) ||
    // Certains dramas encodent la saison autrement : « Weak Hero Class 1 / Class 2 ».
    hay.match(/\bclass\s*0*(\d{1,2})\b/);
  return m ? Number(m[1]) : null;
}

/** Annee portee par un titre ou une release. */
export function yearInTitle(title: string): number | null {
  const m = title.match(/\b(19|20)(\d{2})\b/);
  return m ? Number(m[0]) : null;
}

/**
 * MOTS QUI NE DESIGNENT AUCUNE OEUVRE.
 *
 * Vocabulaire de release et de description : ils apparaissent dans les noms de fichiers de
 * toutes les series du monde, donc leur presence ne dit rien sur l'identite de celle-ci.
 * On les ignore quand on cherche un mot ETRANGER au titre (voir `matchesTitle`).
 */
const BRUIT = new Set([
  // saison / episode / integrale
  'season', 'saison', 'series', 'serie', 'complete', 'completa', 'integrale', 'pack', 'batch',
  'episode', 'episodes', 'ep', 'vol', 'volume', 'part', 'partie', 'final', 'finale',
  // provenance et format
  'hdtv', 'web', 'webrip', 'webdl', 'dl', 'bluray', 'brrip', 'bdrip', 'dvdrip', 'hdrip',
  'remux', 'proper', 'repack', 'extended', 'uncut', 'digital', 'scan', 'raw',
  // codecs et pistes
  'x264', 'x265', 'h264', 'h265', 'hevc', 'avc', 'xvid', 'aac', 'ac3', 'dts', 'flac', 'mp3',
  'ddp', 'atmos', 'hdr', 'sdr', 'dv', '10bit', '8bit',
  // langues et sous-titrage
  'french', 'truefrench', 'vf', 'vff', 'vfq', 'vostfr', 'vost', 'vo', 'multi', 'subfrench',
  'english', 'eng', 'sub', 'subs', 'subbed', 'dub', 'dubbed', 'hardsub',
  // descripteurs d'oeuvre, jamais discriminants dans ce creneau
  'drama', 'dramas', 'thai', 'korean', 'japanese', 'chinese', 'taiwanese', 'asian',
  'coreen', 'coreenne', 'thailandais', 'japonais', 'chinois',
  // MENTIONS DE VERSION. Elles qualifient l'EDITION, pas l'oeuvre : « Squid Game
  // Remastered » et « Squid Game » sont la meme serie.
  'remastered', 'uncensored', 'limited', 'directors', 'cut', 'theatrical', 'unrated',
  'aka', 'alias', 'special', 'ova', 'oav', 'bonus', 'making',
  // TYPE DE MEDIA. « Your Name Movie » est « Your Name » ; ces mots ne discriminent rien.
  'movie', 'film', 'tv', 'uhd', 'dolby',
  // PLATEFORMES. Elles disent d'ou vient le fichier, jamais ce qu'il contient.
  'netflix', 'nf', 'viki', 'iqiyi', 'wetv', 'viu', 'disney', 'dsnp', 'hulu', 'amazon',
  'prime', 'amzn', 'hbo', 'max', 'apple', 'atvp', 'crunchyroll', 'cr', 'kocowa',
]);

/**
 * Un jeton est-il un MARQUEUR D'EPISODE isole ?
 *
 * `E01`, `EP01`, `S01E03` : ils decrivent la position dans la serie, pas son titre.
 * `noyauDeRelease` coupe deja sur `S01`, mais un nom qui porte `E01` SANS saison
 * (`Squid.Game.E01.1080p`) n'etait coupe nulle part, et `e01` passait pour un mot du titre.
 */
const estMarqueurEpisode = (jeton: string): boolean => /^(?:s\d{1,2})?e(?:p)?\d{1,4}$/.test(jeton);

/**
 * LE NOYAU D'UN NOM DE RELEASE : ce qui precede le premier marqueur technique.
 *
 * Un nom de release s'ecrit « <titre> <marqueur> <le reste> » — `Squid Game S01 1080p WEB-DL`.
 * Tout ce qui suit le premier marqueur decrit le FICHIER, pas l'oeuvre. Comparer le titre
 * cherche au nom entier revient a le noyer dans du vocabulaire technique.
 *
 * On ne coupe PAS sur une annee nue : « Reply 1988 » et « 1987 » portent leur annee DANS
 * leur titre. Une annee entre parentheses, elle, est retiree avec les autres enveloppes.
 */
export function noyauDeRelease(nom: string): string {
  const marqueurs = [
    /\bs\d{1,2}(?:\s*e\d{1,3})?\b/i,        // S01, S01E03
    /\b(?:sais?on|season)\b/i,
    // SEPARATEUR D'EPISODE DE FANSUB : « Alice in Borderland - 05 - The Deadly Game ». Le
    // numero d'episode (et le titre d'episode qui le suit) decrivent la position, pas
    // l'oeuvre. Sans cette coupe, « deadly »/« game » passaient pour des mots etrangers et
    // faisaient rejeter une release Nyaa parfaitement legitime. L'espace-tiret-espace evite
    // de couper « Spider-Man » ou « 9-1-1 » (pas d'espaces autour du tiret).
    /\s-\s*\d{1,4}\b/,
    /\b(?:480|576|720|1080|1440|2160)p\b/i,
    /\b(?:hdtv|web-?dl|webrip|bluray|brrip|bdrip|dvdrip|hdrip|remux)\b/i,
    /\b(?:x26[45]|h\.?26[45]|hevc|xvid)\b/i,
  ];
  // LES ENVELOPPES NE FONT PAS PARTIE DU TITRE, ET ON LES RETIRE D'ABORD.
  //
  // `[SubsPlease]`, `[Erai-raws]`, `[TeamFR]`, `(Netflix)` : signatures de groupe ou de
  // plateforme, elles ouvrent la MAJORITE des noms sur les trackers de fansub. Les laisser
  // dans le noyau faisait rejeter la forme dominante de Nyaa.
  //
  // ⚠️ L'ORDRE EST LE CORRECTIF. Retirer les enveloppes APRES avoir calcule la coupe
  // appliquait un indice dans `nom` a une chaine devenue plus courte : tous les indices
  // glissaient vers la gauche, la coupe tombait trop a droite et laissait les marqueurs
  // techniques dans le noyau. On retire d'abord, on coupe ensuite.
  const sansEnveloppe = nom
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    // L'EXTENSION EST UN FAIT DE FICHIER, jamais un mot du titre. Liste FERMEE : on ne veut
    // pas couper un titre qui finit par un point suivi de deux lettres.
    .replace(/\.(mkv|mp4|avi|m2ts|ts|wmv|flv|mov|webm|mpg|mpeg|ogm|rmvb)\s*$/i, ' ');
  let coupe = sansEnveloppe.length;
  for (const m of marqueurs) {
    const t = m.exec(sansEnveloppe);
    if (t && t.index < coupe) coupe = t.index;
  }
  const noyau = sansEnveloppe.slice(0, coupe).trim();
  // Un marqueur en tete rendrait un noyau vide : on garde alors le nom entier plutot que
  // de ne plus rien avoir a comparer.
  return noyau || nom;
}

/** Un mot qui, s'il est etranger au titre, signale une AUTRE oeuvre. */
function significatif(jeton: string): boolean {
  if (BRUIT.has(jeton)) return false;
  if (estMarqueurEpisode(jeton)) return false;
  if (/^\d+$/.test(jeton)) return false;          // numeros de saison, annees, resolutions
  // Les ecritures asiatiques ne se decoupent pas en mots : un seul jeton porte souvent le
  // titre entier, et l'absence d'un tel jeton dans une forme latine ne prouve rien.
  if (!/^[a-z0-9]+$/.test(jeton)) return false;
  return jeton.length >= 3;                        // « of », « et », « la » ne discriminent pas
}

export interface MatchOptions {
  /** Score minimal accepte. Au-dessous, on considere que ce n'est pas la meme oeuvre. */
  threshold?: number;
  /** Saison attendue. Si le candidat en annonce une differente, il est rejete. */
  season?: number;
  /** Annee attendue. Un ecart de plus d'un an disqualifie. */
  year?: number;
  /**
   * VRAI quand l'oeuvre demandee est un FILM.
   *
   * Un nom de release qui annonce une saison ou un numero d'episode decrit une SERIE. Il ne
   * peut donc pas etre le film cherche — quel que soit son score de titre. C'est une
   * impossibilite, pas une preference, et elle n'a pas de faux negatif : un film n'annonce
   * jamais « S09E06 ».
   */
  film?: boolean;
}

const DEFAULT_THRESHOLD = 0.75;

/**
 * Le candidat correspond-il a l'une des formes connues du titre ?
 *
 * `titles` contient le titre original, le titre FR, et les alternatifs : il suffit
 * qu'UNE forme corresponde. C'est ce qui rattrape les romanisations.
 */
export function matchesTitle(candidate: string, titres: string[], opts: MatchOptions = {}): boolean {
  const threshold = opts.threshold ?? DEFAULT_THRESHOLD;
  // Une forme degeneree ne doit pas peser dans le vote : elle dirait « oui » a tout.
  const titles = formesUtiles(titres);

  if (opts.season !== undefined) {
    const s = seasonInTitle(candidate);
    // Un candidat SANS saison annoncee reste recevable (la saison 1 ne s'ecrit
    // presque jamais). Un candidat qui en annonce une AUTRE est rejete sans appel.
    if (s !== null && s !== opts.season) return false;
  }

  if (opts.year !== undefined) {
    const y = yearInTitle(candidate);
    if (y !== null && Math.abs(y - opts.year) > 1) return false;
  }

  // UN EPISODE N'EST PAS UN FILM.
  //
  // Mesure sur l'oeuvre « Hope » (film) : « ER S09E06 One Can Only Hope 1080p NF WEB-DL »
  // etait propose. Son noyau vaut « ER » (jeton trop court pour compter comme mot etranger),
  // et « hope » suffisait a un score de 1,00 (`tokenSetScore` divise par le plus petit
  // ensemble). Rien ne disait qu'un episode de serie ne peut pas etre un film.
  if (opts.film) {
    if (seasonInTitle(candidate) !== null) return false;
    if (tokenize(candidate).some(estMarqueurEpisode)) return false;
  }

  if (!titles.some((t) => t && tokenSetScore(candidate, t) >= threshold)) return false;

  // AUCUN MOT SIGNIFIANT DU NOYAU DE LA RELEASE NE DOIT ETRE ETRANGER A L'OEUVRE.
  //
  // `tokenSetScore` divise par le PLUS PETIT des deux ensembles de jetons — juste pour
  // « Squid Game » contre « Squid Game Season 1 », faux des que les jetons en trop ne sont
  // pas du bruit mais UN AUTRE TITRE. Mesure sur « Kiss Me » (drama thai) : « Kiss Me First »
  // (serie britannique) et « Kiss Him, Not Me » (un manga) scoraient 1,00. Aucun ne porte
  // d'annee exploitable, le garde-fou de l'annee ne pouvait rien.
  //
  // On compare le NOYAU — ce qui precede le premier marqueur technique — et l'on refuse s'il
  // contient un mot qu'AUCUNE forme connue du titre ne justifie. L'union de toutes les formes
  // rend la regle sure : un mot porte par une forme alternative est sauf.
  const connus = new Set<string>();
  for (const t of titles) for (const j of tokenize(t)) connus.add(j);
  const jetonsNoyau = tokenize(noyauDeRelease(candidate));
  const etrangers = jetonsNoyau.filter((j) => significatif(j) && !connus.has(j));
  if (etrangers.length > 0) return false;

  // …ET LE NOYAU DOIT CONTENIR AU MOINS UN MOT DU TITRE.
  //
  // L'absence de mot ETRANGER ne suffit pas : un noyau vide de tout jeton comparable la
  // satisfait sans rien prouver. Le score se calcule sur le nom ENTIER (enveloppes
  // comprises), donc un titre peut « correspondre » par un mot trouve dans le nom du GROUPE.
  // Cas reel pour « Hope » : un doujinshi ou « hope » n'apparait que dans « Millions Hope »,
  // le nom du cercle entre crochets ; enveloppes retirees, il ne reste que du japonais.
  return jetonsNoyau.some((j) => connus.has(j));
}

/** Meilleur candidat d'une liste, ou null si aucun ne franchit le seuil. */
export function bestMatch<T>(
  items: T[],
  titleOf: (item: T) => string,
  titres: string[],
  opts: MatchOptions = {},
): T | null {
  // Meme raison que dans matchesTitle : on note sur les formes qui discriminent.
  const titles = formesUtiles(titres);
  let best: T | null = null;
  let bestScore = opts.threshold ?? DEFAULT_THRESHOLD;

  for (const item of items) {
    const name = titleOf(item);
    if (!matchesTitle(name, titles, opts)) continue;
    const score = Math.max(...titles.map((t) => tokenSetScore(name, t)));
    if (score >= bestScore) {
      // A score egal, on prefere le titre le plus court : il porte moins de mentions
      // parasites (« Squid Game » plutot que « Squid Game Special Edition »).
      if (score > bestScore || (best && normalizeTitle(name).length < normalizeTitle(titleOf(best)).length)) {
        best = item;
        bestScore = score;
      } else if (!best) {
        best = item;
        bestScore = score;
      }
    }
  }
  return best;
}

/**
 * Confirmation par l'image TMDB (niveau 2, quand l'utilisateur a une cle TMDB).
 *
 * Les vignettes KissKH sont des chemins TMDB bruts :
 *   https://media.themoviedb.org/t/p/w1000_and_h563_face/vOgGdN0vBOnhtjbe3i86SQRdQA1.jpg
 * Le nom de fichier EST l'identifiant d'image TMDB. Une egalite exacte avec une image
 * de la fiche TMDB candidate n'est donc pas une heuristique : c'est une preuve.
 */
export function tmdbImagePath(url: string): string | null {
  if (!url) return null;
  const m = url.match(/\/([A-Za-z0-9]{20,}\.(?:jpg|png|webp))(?:$|\?)/);
  return m ? `/${m[1]}` : null;
}

/** Le chemin d'image de la vignette figure-t-il dans les images de la fiche TMDB ? */
export function confirmByTmdbImage(thumbnailUrl: string, tmdbImagePaths: string[]): boolean {
  const path = tmdbImagePath(thumbnailUrl);
  if (!path) return false;
  return tmdbImagePaths.includes(path);
}
