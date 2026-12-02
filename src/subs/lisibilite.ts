// Une piste annoncee dans une langue porte-t-elle vraiment du texte dans cette langue ?
//
// POURQUOI CE MODULE EXISTE. Le 2026-09-13, sur `movie/tmdb:1375646`, l'addon annonçait
// une piste `fre` parfaitement ordinaire — `dramallyu-0`, 137 Ko, 1271 repliques. Ouverte,
// elle contenait ceci :
//
//     00:01:03.863 --> 00:01:05.995
//     8qV15XU5bu8IdCcLpnOj5EZIWO1dwNdhwMK1x/3lMw4phY/4q0HZmbJoTbw804AG
//
// 1271 repliques sur 1271, soit CENT POUR CENT du fichier, etaient du chiffre KissKH que
// nous n'avions pas su dechiffrer. Le televiseur affichait donc du vide sur un film entier.
//
// ET LE PIRE N'ETAIT PAS LA. Cette piste comptait comme « il existe un sous-titre francais »,
// ce qui SUPPRIMAIT la traduction automatique de secours — alors qu'une piste anglaise
// lisible attendait juste a côte. Un fichier illisible privait l'utilisateur du seul
// francais qu'on pouvait lui donner.
//
// LA LEÇON, et c'est elle qu'on encode ici : une ligne de catalogue n'est pas une preuve.
// Tant qu'on n'a pas REGARDE le contenu, on ne sait pas si une piste existe.

/**
 * Texte des repliques, horodatages et numerotation ecartes.
 *
 * On coupe sur les lignes `-->` et non sur les lignes vides : certains SRT separent leurs
 * repliques par une ligne contenant une espace, ou par rien du tout.
 */
function repliques(vtt: string): string[] {
  const out: string[] = [];
  let courante: string[] | null = null;
  const clore = (): void => {
    const texte = courante?.join('\n').trim();
    if (texte) out.push(texte);
  };
  for (const ligne of vtt.replace(/\r\n?/g, '\n').split('\n')) {
    if (ligne.includes('-->')) {
      // Le numero de la replique suivante s'est glisse en fin de celle-ci.
      if (courante && /^\d+$/.test(courante[courante.length - 1] ?? '')) courante.pop();
      clore();
      courante = [];
    } else if (courante && ligne.trim() !== '') {
      courante.push(ligne.trim());
    }
  }
  clore();
  return out;
}

/**
 * Une replique qui n'est qu'un JETON OPAQUE — un seul mot, alphabet base64, assez long
 * pour ne pas etre un mot de dialogue.
 *
 * Le dialogue a des espaces, des accents, de la ponctuation. « Là, le camion rouge. »
 * n'est pas confondable avec « qvnD2qOF4Jo7gRCX21u+kg== ». Mesure sur les deux fichiers
 * reels ayant motive ce module : 1271/1271 pour la piste chiffree, 0/1751 pour la piste
 * traduite de la meme œuvre.
 */
const JETON_OPAQUE = /^[A-Za-z0-9+/]{16,}={0,2}$/;

/** Au-dela, ce n'est plus une replique : c'est un fichier entier tombe dans une seule case. */
const LONGUEUR_ABSURDE = 2000;

/**
 * La piste porte-t-elle du texte lisible ?
 *
 * Volontairement PERMISSIVE : un fichier a moitie abime reste servi — un sous-titre partiel
 * vaut mieux que rien, c'est le principe de tout ce dossier. On ne refuse que ce qui ne peut
 * etre lu par personne : le vide, le chiffre, et le fichier qui n'a pas de structure.
 */
export function estLisible(vtt: string | null | undefined): boolean {
  if (!vtt) return false;
  const rs = repliques(vtt);
  if (rs.length === 0) return false;

  // Une seule replique de plusieurs kilo-octets : c'est un fichier dont les sauts de ligne
  // ont ete perdus en route (enveloppe JSON non defaite, par exemple), pas un dialogue.
  if (rs.length === 1 && rs[0].length > LONGUEUR_ABSURDE) return false;

  // LE SEUIL DIT CE QUE LA DOCSTRING PROMET, et pas autre chose.
  //
  // Il valait `opaques * 2 < rs.length` : rejet a EXACTEMENT la moitie. Une revue
  // independante a execute la frontiere — 49 % de chiffre : lisible ; 50 % : rejete — et
  // releve que le contrat annonce « volontairement PERMISSIVE : un fichier a moitie abime
  // reste servi ». Un fichier a moitie abime etait justement celui qu'on jetait.
  //
  // Les DEUX TIERS, donc : une piste dont un tiers des repliques reste lisible garde assez
  // de texte pour suivre un episode, et aucun fichier reellement chiffre n'approche ce
  // ratio — les cas reels mesures sont a 100 % ou a 0 %.
  const opaques = rs.filter((t) => t.split('\n').every((l) => JETON_OPAQUE.test(l))).length;
  return opaques * 3 < rs.length * 2;
}

/** Seul `illisible` autorise a retirer une piste : `inconnu` (reseau, delai) ne conclut rien. */
export type Verdict = 'lisible' | 'illisible' | 'inconnu';

/** Chaque verification est un telechargement : on ne regarde que les premieres pistes. */
const MAX_PISTES_VERIFIEES = 3;

/** Le lecteur attend la liste. Une piste se telecharge d'ordinaire en moins d'une seconde. */
const BUDGET_VERIFICATION_MS = 3_000;

/**
 * Retire les pistes dont on a CONSTATE qu'elles sont illisibles.
 *
 * A appeler AVANT de chercher les langues manquantes : une piste `fre` chiffree comptait
 * comme du francais, et empechait OpenSubtitles d'en fournir un vrai.
 */
export async function ecarterIllisibles<T extends { url: string; lang: string }>(
  pistes: T[],
  langs: string[],
  verdict: (url: string) => Promise<Verdict>,
  budgetMs = BUDGET_VERIFICATION_MS,
): Promise<T[]> {
  const aVoir = langs.flatMap((l) => pistes.filter((p) => p.lang === l)).slice(0, MAX_PISTES_VERIFIEES);
  if (aVoir.length === 0) return pistes;

  const illisibles = new Set<string>();
  const examens = aVoir.map(async (p) => {
    const v = await verdict(p.url).catch((): Verdict => 'inconnu');
    if (v === 'illisible') illisibles.add(p.url);
  });
  let minuterie: NodeJS.Timeout | undefined;
  const delai = new Promise<void>((r) => {
    minuterie = setTimeout(r, budgetMs);
  });
  await Promise.race([Promise.all(examens), delai]);
  clearTimeout(minuterie);
  // Copie figee par le filtre : un verdict tardif ne change plus la liste rendue.
  return pistes.filter((p) => !illisibles.has(p.url));
}
