// CHIFFRER UNE CONFIGURATION EN SEGMENT — sans JAMAIS reconduire une identite non prouvee.
//
// Cette route vit dans son propre fichier pour une raison precise : elle porte un invariant
// de securite, et definie en ligne dans `index.ts` elle n'etait testable par personne
// (l'importer demarrait le serveur). Un invariant qu'aucun test ne peut exercer n'est pas
// garde. Voir src/routes/encodeur.test.ts.

import type { Request, Response } from 'express';
import { randomBytes } from 'node:crypto';
import {
  parseConfig, encodeConfig, estSentinelle, chiffrementDisponible,
  CHAMPS_CLES, CHAMPS_REGLAGES,
} from '../core/config';
import { estChiffre, dechiffrer } from '../core/crypto';

/** Champs qui donnent acces a un service tiers. Ils ne ressortent JAMAIS du serveur. */
const CHAMPS_SECRETS = CHAMPS_CLES;

/** Texte non vide, borne. Les champs libres arrivent tels quels du navigateur. */
function asTexte(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v.trim();
  return t.length > 0 ? t : undefined;
}

/**
 * Chiffre une configuration en segment.
 *
 * ⚠️ LE PRECEDENT VIENT DU CHEMIN, JAMAIS DU CORPS, ET IL DOIT ETRE CHIFFRE PAR CETTE
 * INSTANCE — c'est tout le sujet.
 *
 * Cette route reconduit l'`uid`, qui etiquette une installation (et cloisonnera les
 * profils le jour ou on les ajoute). Elle lisait autrefois le precedent dans un champ
 * `_precedent` pose librement dans le CORPS, et en reconduisait l'uid. Or cette route est
 * un ORACLE PUBLIC qui chiffre ce qu'on lui donne : n'importe qui pouvait donc poser l'uid
 * d'autrui et obtenir un segment parfaitement chiffre le portant. « Chiffre par cette
 * instance » ne dit rien de QUI le detient ; le chiffrement authentifie prouve l'origine,
 * jamais la propriete — les confondre etait l'erreur.
 *
 * Deux barrieres desormais :
 *   1. Le precedent est lu dans le SEGMENT DU CHEMIN (`/<segment>/api/config/encoder`),
 *      que l'appelant doit donc DETENIR. Un `_precedent` dans le corps est ignore.
 *   2. Il doit etre CHIFFRE par cette instance (donc qu'elle sait dechiffrer) : un segment
 *      en clair est lisible et reformable par quiconque, il ne prouve RIEN. Sans preuve,
 *      on tire un uid NEUF plutot que de reconduire une identite que personne n'a prouve
 *      posseder.
 *
 * On ne melange pas deux questions. L'UID exige une possession prouvee. Les CLES et les
 * REGLAGES, eux, n'ont rien a prouver : ils viennent de ce que l'appelant a lui-meme
 * fourni, les reconduire ne lui apprend rien qu'il ne sache deja — et les refuser en bloc
 * lui ferait perdre, en silence, les cles qu'il possedait.
 *
 * Mode degrade : quand le chiffrement n'est pas disponible (pas de TOKEN_SECRET), le clair
 * est la SEULE forme qui existe sur cette instance. Exiger un chiffre y reviendrait a
 * casser le produit pour se proteger d'une attaque qui n'a plus d'objet — on reconduit donc
 * sur segment clair dans ce cas, et seulement dans ce cas.
 */
export const handleEncoder = (req: Request, res: Response): void => {
  const cfg = parseConfig(null);
  const body = (req.body ?? {}) as Record<string, unknown>;

  // Le precedent vient du CHEMIN. Il ne compte comme preuve d'identite que s'il est
  // chiffre-et-dechiffrable par cette instance, ou — chiffrement indisponible — s'il
  // existe tout court (le clair est alors la seule forme possible).
  const brut = String(req.params.config || '');
  const chiffreLisible = !!brut && estChiffre(brut) && dechiffrer(brut) !== null;
  const identiteProuvee = chiffreLisible || (!!brut && !chiffrementDisponible());
  const precedent = parseConfig(brut || null);

  const aVider = Array.isArray(body._vider) ? (body._vider as string[]) : [];
  for (const champ of CHAMPS_SECRETS) {
    // Le formulaire affiche une SENTINELLE (des puces) a la place d'une cle enregistree,
    // et il est cense ne jamais la renvoyer. On le verifie quand meme ICI : une page en
    // cache ou une erreur de script suffirait sinon a remplacer la vraie cle par des
    // puces, et l'utilisateur perdrait son acces sans rien avoir tape. La protection ne
    // peut pas vivre que dans le navigateur.
    if (estSentinelle(body[champ])) delete body[champ];
    if (aVider.includes(champ)) continue;
    if (!body[champ] && precedent[champ]) body[champ] = precedent[champ];
  }

  // On repasse par parseConfig pour VALIDER : le formulaire ne doit pas pouvoir injecter
  // des champs arbitraires dans le blob.
  const propre = parseConfig(
    Buffer.from(JSON.stringify(body), 'utf-8').toString('base64url'),
  );
  const aChange = (k: keyof typeof propre): boolean =>
    JSON.stringify(propre[k]) !== JSON.stringify(cfg[k]);

  const compact: Record<string, unknown> = {};
  for (const champ of CHAMPS_CLES) {
    if (propre[champ]) compact[champ] = propre[champ];
  }

  // IDENTITE. Le pseudo est purement lisible et accompagne l'uid. On ne le regenere pas.
  const pseudo = estSentinelle(body.pseudo) ? undefined : asTexte(body.pseudo);
  if (pseudo) compact.pseudo = pseudo.replace(/[\r\n\t]/g, ' ').slice(0, 32);
  else if (precedent.pseudo) compact.pseudo = precedent.pseudo;

  // Huit octets, non plus quatre. Meme l'oracle ferme, l'uid reste la SEULE barriere entre
  // deux installations : lui laisser 32 bits, c'est laisser un espace qu'on parcourt. Les
  // uid deja emis sont reconduits tels quels — ils restent lisibles.
  const uidReconduit = identiteProuvee ? precedent.uid : undefined;
  compact.uid = uidReconduit || randomBytes(8).toString('hex');

  for (const champ of CHAMPS_REGLAGES) {
    if (aChange(champ)) compact[champ] = propre[champ];
  }

  // ON DIT QUAND L'IDENTITE CHANGE. Un lien ancien en clair repart avec un uid neuf : ses
  // traces restent attachees a l'ancien, et personne ne devinerait pourquoi. Le silence
  // etait la moitie du defaut.
  res.json({
    config: encodeConfig(compact),
    chiffre: chiffrementDisponible(),
    identiteNeuve: !uidReconduit,
    ...(brut && !identiteProuvee
      ? {
          avis: "Ce lien n'etait pas chiffre par cette instance : une nouvelle identite a "
            + "ete creee. Les traces rattachees a l'ancien lien ne suivent pas.",
        }
      : {}),
  });
};
