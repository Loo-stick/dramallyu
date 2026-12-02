// Dechiffrement des pistes de sous-titres KissKH.
//
// Toutes les pistes ne sont pas en clair. Le lecteur du site (chunk 876) revele :
//
//   var ext = src.split('.').pop();
//   onload = ext !== 'srt'
//     ? (ext === 'txt' ? b1(cue.text) : ext === 'txt1' ? b2(cue.text) : b3(cue.text))
//     : rienAFaire;
//
// Point important : c'est le TEXTE DE CHAQUE SOUS-TITRE qui est chiffre, pas le
// fichier. La structure (horodatages, numerotation) reste lisible ; seules les
// repliques sont brouillees.
//
// b1, b2 et b3 appellent a1, a2 et a3 : trois AES-128-CBC a cle et IV FIXES.
//
// ON N'EXECUTE PLUS LEUR CODE. La version precedente le faisait tourner dans `node:vm`, et
// n'a jamais rien dechiffre avec a2 et a3 : ces deux fonctions lisent d'abord
// `window.location.href`, absent de notre bac a sable. Les cles ont ete relevees en LISANT
// `scripts.js` et `scripts.<hash>.js` le 2026-12-02, ce qui evite aussi d'executer du code
// distant sur le serveur et de dependre de son telechargement.
//
// ETAT DE VERIFICATION : `.txt2` verifie sur une piste reelle, 1271 repliques sur 1271.
// `.txt` et `.txt1` viennent de la meme lecture mais n'ont PAS ete essayes sur une vraie
// piste. Si KissKH change ses cles, le resultat est refuse et la piste ecartee.

import { createDecipheriv } from 'node:crypto';

interface Cle {
  cle: string;
  iv: string;
}

const CLE_TXT: Cle = { cle: '8056483646328763', iv: '6852612370185273' };
const CLE_TXT1: Cle = { cle: 'AmSmZVcH93UQUezi', iv: 'ReBKWW8cqdjPEnF6' };
/** Le site range ici toute autre extension. */
const CLE_AUTRE: Cle = { cle: 'sWODXX04QRTkHdlZ', iv: '8pwhapJeC4hrS9hO' };

const UTF8_STRICT = new TextDecoder('utf-8', { fatal: true });

/** Une replique en clair, ou null : mauvaise cle, texte non chiffre, octets invalides. */
function dechiffrerReplique(texte: string, { cle, iv }: Cle): string | null {
  try {
    const d = createDecipheriv('aes-128-cbc', Buffer.from(cle), Buffer.from(iv));
    const clair = UTF8_STRICT.decode(Buffer.concat([d.update(texte, 'base64'), d.final()]));
    // `semblePlausible` refuse moins de deux caracteres ; « ? » est pourtant une replique.
    return clair.length === 1 || semblePlausible(clair) ? clair : null;
  } catch {
    return null;
  }
}

/** Extension utile d'une URL de sous-titre : `.../fichier.txt1?x=1` -> `txt1`. */
export function extensionDe(url: string): string {
  const sansQuery = url.split(/[?#]/)[0];
  // ON NE REGARDE QUE LE DERNIER SEGMENT DU CHEMIN. Chercher le dernier point dans l'URL
  // ENTIERE remontait dans le NOM D'HOTE des qu'un chemin n'avait pas d'extension :
  // `https://sub.cdnvideo11.shop/y/piste` rendait « shop/y/piste ». C'etait sans
  // consequence tant qu'on enumerait les extensions chiffrees — une chaine pareille n'y
  // figurait jamais. Des l'instant ou l'on enumere celles EN CLAIR, la meme URL devient
  // « chiffree », et une piste parfaitement lisible cesse d'etre servie.
  const dernier = sansQuery.slice(sansQuery.lastIndexOf('/') + 1);
  const point = dernier.lastIndexOf('.');
  return point === -1 ? '' : dernier.slice(point + 1).toLowerCase();
}

/**
 * Une piste demande-t-elle un dechiffrement ?
 *
 * L'ORDRE DES DEUX CONDITIONS A ETE INVERSE, et c'est une correction, pas un gout.
 *
 *   1. L'URL vient de KissKH. Cet addon agrege plusieurs sources ; le chiffrement est une
 *      particularite de KissKH seul. C'est CETTE condition qui protege les `.gz`
 *      d'OpenSubtitles — du SRT simplement compresse, que `toVtt` decompresse tres bien —
 *      et non la liste d'extensions.
 *   2. L'extension n'est pas un format en clair connu. Le chargeur du site dit
 *      exactement cela (voir l'en-tete de ce fichier) : `ext !== 'srt'` -> dechiffrer.
 *
 * CE QUE LA VERSION PRECEDENTE COUTAIT. Elle enumerait `txt` et `txt1`, en laissant
 * `txt2` — la troisieme branche, celle que `dechiffrerVtt` traite pourtant depuis le
 * premier jour — passer pour du texte en clair. Constate le 2026-09-13 sur
 * `movie/tmdb:1375646` : 1271 repliques de base64 servies telles quelles sous l'etiquette
 * « francais », sur un film entier. Enumerer ce qui est chiffre demande de connaitre a
 * l'avance toutes les formes du site ; enumerer ce qui est EN CLAIR ne demande de
 * connaitre que les formats de sous-titres, qui, eux, ne changent pas.
 */
const EXTENSIONS_EN_CLAIR = new Set(['srt', 'vtt', 'ass', 'ssa', 'sub', 'gz']);

export function estChiffre(url: string): boolean {
  let hote: string;
  try {
    hote = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (!hote.includes('kisskh') && !hote.includes('cdnvideo')) return false;
  const ext = extensionDe(url);
  return ext !== '' && !EXTENSIONS_EN_CLAIR.has(ext);
}

/**
 * Un texte dechiffre est-il credible ?
 *
 * Sans ce controle, une fonction inadaptee produirait des octets aleatoires qu'on
 * afficherait par-dessus la video. On exige donc une proportion raisonnable de
 * caracteres imprimables.
 */
export function semblePlausible(texte: string): boolean {
  if (!texte || texte.length < 2) return false;
  let imprimables = 0;
  for (const c of texte) {
    const code = c.codePointAt(0) ?? 0;
    if (code === 9 || code === 10 || code === 13 || (code >= 32 && code !== 0xfffd)) imprimables++;
  }
  return imprimables / texte.length > 0.9;
}

/**
 * Dechiffre les repliques d'un VTT. Rend null si l'operation n'aboutit pas — l'appelant
 * doit alors ne rien servir.
 *
 * On ne touche QUE les lignes de texte : la ligne `WEBVTT`, les horodatages
 * (`--> `) et les lignes vides restent telles quelles.
 */
export function dechiffrerVtt(vtt: string, urlSource: string): string | null {
  const ext = extensionDe(urlSource);
  const cle = ext === 'txt' ? CLE_TXT : ext === 'txt1' ? CLE_TXT1 : CLE_AUTRE;

  const lignes = vtt.split('\n');
  const sortie: string[] = [];
  let dechiffrees = 0;
  let echecs = 0;

  for (const ligne of lignes) {
    const brute = ligne.trim();
    const estStructure =
      brute === '' ||
      brute === 'WEBVTT' ||
      brute.includes('-->') ||
      /^\d+$/.test(brute) ||
      brute.startsWith('NOTE ');

    if (estStructure) {
      sortie.push(ligne);
      continue;
    }

    const clair = dechiffrerReplique(brute, cle);
    if (clair === null) echecs++;
    else dechiffrees++;
    sortie.push(clair ?? ligne);
  }

  // Si l'essentiel a echoue, c'est que ce n'etait pas la bonne fonction (ou pas du
  // contenu chiffre). Mieux vaut renoncer que servir un melange incoherent.
  if (dechiffrees === 0 || echecs > dechiffrees) return null;
  return sortie.join('\n');
}
