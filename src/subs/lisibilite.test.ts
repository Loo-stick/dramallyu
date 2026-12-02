// Ce que ce fichier verrouille : une piste annoncee dans une langue porte-t-elle vraiment
// du texte ? La question a l'air rhetorique jusqu'au jour ou l'on sert 1271 repliques de
// base64 sous l'etiquette « francais », sur un film entier.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estLisible, ecarterIllisibles, type Verdict } from './lisibilite';

const cue = (n: number, texte: string) => `00:0${n}:00.000 --> 00:0${n}:02.000\n${texte}`;
const vtt = (...blocs: string[]) => `WEBVTT\n\n${blocs.join('\n\n')}\n`;

test('du dialogue ordinaire est lisible', () => {
  assert.equal(estLisible(vtt(cue(1, 'Là, le camion rouge.'), cue(2, 'Hiro !'))), true);
});

test('CE QUI A MOTIVE CE MODULE : une piste KissKH restee chiffree est refusee', () => {
  // Repliques reelles de `cdec82bc….fr.txt2`, annoncee `fre` par l addon le 2026-09-13.
  const chiffre = vtt(
    cue(1, '8qV15XU5bu8IdCcLpnOj5EZIWO1dwNdhwMK1x/3lMw4phY/4q0HZmbJoTbw804AG'),
    cue(2, 'qvnD2qOF4Jo7gRCX21u+kg=='),
    cue(3, '+wzwADV79BH0Smk4oT4Auq/ViDldwPAfAtVX0YMEACc='),
  );
  assert.equal(estLisible(chiffre), false);
});

test('un fichier vide, absent ou sans replique n est pas lisible', () => {
  assert.equal(estLisible(''), false);
  assert.equal(estLisible(null), false);
  assert.equal(estLisible('WEBVTT\n\nNOTE ceci est un commentaire\n'), false);
});

test('LA FRONTIERE EXACTE, la ou le contrat se verifie', () => {
  // La docstring promet « permissive : un fichier a moitie abime reste servi ». Le seuil
  // valait 50 %, donc rejetait exactement ce cas — releve en revue independante, qui a
  // execute 49 % (lisible) contre 50 % (rejete). Le seuil est aux DEUX TIERS.
  const aTaux = (opaques: number, total: number) =>
    vtt(...Array.from({ length: total }, (_, i) =>
      cue(1, i < opaques ? 'qvnD2qOF4Jo7gRCX21u+kg==' : `Replique numero ${i}.`)));
  assert.equal(estLisible(aTaux(5, 10)), true, 'la moitie abimee reste servie');
  assert.equal(estLisible(aTaux(6, 10)), true, '60 % : encore du texte a lire');
  assert.equal(estLisible(aTaux(7, 10)), false, '70 % : il ne reste plus de quoi suivre');
  // Les cas REELS mesures sont aux extremes, jamais a la frontiere.
  assert.equal(estLisible(aTaux(10, 10)), false, 'la piste KissKH reelle : 100 %');
  assert.equal(estLisible(aTaux(0, 10)), true, 'la traduction reelle : 0 %');
});

test('une piste a moitie abimee reste servie : on ne refuse que l illisible', () => {
  // Deux repliques opaques sur cinq : le reste se lit, donc la piste vaut mieux que rien.
  const melange = vtt(
    cue(1, 'Bonjour.'),
    cue(2, 'qvnD2qOF4Jo7gRCX21u+kg=='),
    cue(3, 'Comment vas-tu ?'),
    cue(4, '8qV15XU5bu8IdCcLpnOj5EZIWO1dwNdhw=='),
    cue(5, 'Très bien, merci.'),
  );
  assert.equal(estLisible(melange), true);
});

test('un mot isole tres long ne condamne pas la piste', () => {
  // « Anticonstitutionnellement » passe le motif du jeton opaque — c est assume. Une piste
  // entiere de mots isoles de plus de seize lettres n existe pas, et la MAJORITE protege.
  assert.equal(estLisible(vtt(cue(1, 'Oui'), cue(2, 'Anticonstitutionnellement'), cue(3, 'Non'))), true);
});

test('un fichier dont les sauts de ligne ont ete perdus est refuse', () => {
  // Cas reel : l enveloppe JSON de KissKH non defaite met TOUT le fichier dans une case.
  assert.equal(estLisible(vtt(cue(1, 'a'.repeat(2500)))), false);
});

test('le CRLF et la numerotation SRT ne genent pas la lecture', () => {
  const srt = 'WEBVTT\r\n\r\n1\r\n00:01:00.000 --> 00:01:02.000\r\nBonjour toi.\r\n';
  assert.equal(estLisible(srt), true);
});

const piste = (lang: string, url: string) => ({ lang, url });

test('une piste illisible est retiree, les autres restent dans l ordre', async () => {
  const verdicts: Record<string, Verdict> = { a: 'illisible', b: 'lisible', c: 'inconnu' };
  const r = await ecarterIllisibles([piste('fre', 'a'), piste('eng', 'b'), piste('fre', 'c')], ['fre', 'eng'], async (u) => verdicts[u]);
  // « inconnu » ne conclut rien : un reseau lent ne fait pas disparaitre un sous-titre.
  assert.deepEqual(r.map((t) => t.url), ['b', 'c']);
});

test('seules les langues demandees sont ouvertes, dans l ordre de preference, et trois au plus', async () => {
  const vues: string[] = [];
  const pistes = [piste('khm', 'k'), piste('eng', 'e1'), piste('fre', 'f1'), piste('fre', 'f2'), piste('eng', 'e2')];
  const r = await ecarterIllisibles(pistes, ['fre', 'eng'], async (u) => {
    vues.push(u);
    return 'lisible';
  });
  assert.deepEqual(vues, ['f1', 'f2', 'e1']);
  assert.equal(r.length, 5);
});

test('une verification qui traine ou echoue ne retire rien et ne bloque pas', async () => {
  const debut = Date.now();
  const r = await ecarterIllisibles(
    [piste('fre', 'lente'), piste('fre', 'casse'), piste('fre', 'chiffree')],
    ['fre'],
    (u) => (u === 'lente' ? new Promise<Verdict>(() => {}) : u === 'casse' ? Promise.reject(new Error('x')) : Promise.resolve('illisible')),
    50,
  );
  assert.deepEqual(r.map((t) => t.url), ['lente', 'casse']);
  assert.ok(Date.now() - debut < 1000);
});

test('des repliques separees autrement que par une ligne vide restent lisibles', () => {
  const blocs = Array.from({ length: 200 }, (_, i) => `${i + 1}\n${cue(1, `Replique numero ${i}.`)}`);
  assert.equal(estLisible(`WEBVTT\n\n${blocs.join('\n \n')}\n`), true, 'ligne contenant une espace');
  assert.equal(estLisible(`WEBVTT\n\n${blocs.join('\n')}\n`), true, 'aucune ligne vide');
});

test('une enveloppe JSON non defaite tient sur une ligne : refusee', () => {
  const ligne = Array.from({ length: 200 }, (_, i) => `${i}\\r\\n${cue(1, 'Bonjour.').replace('\n', '\\r\\n')}`).join('\\r\\n');
  assert.equal(estLisible(`WEBVTT\n\n"${ligne}"\n`), false);
});

test('une replique chiffree sur deux lignes est reconnue comme opaque', () => {
  const l = 'qvnD2qOF4Jo7gRCX21u+kg==';
  assert.equal(estLisible(vtt(cue(1, `${l}\n${l}`), cue(2, l))), false);
});
