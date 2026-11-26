import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  tokenize,
  normalizeTitle,
  bestMatch,
  matchesTitle,
  titreDiscriminant,
  formesUtiles,
  tokenSetScore,
} from './matching';

test('les ecritures asiatiques survivent a la tokenisation', () => {
  // Regression vecue en production. « 성판17: 남자들의 17가지 성적 판타지 » se reduisait
  // a « 1717 » : tous les caracteres coreens etaient effacés, il ne restait que les
  // chiffres. Effacer l'asiatique dans un addon de dramas asiatiques n'a pas de sens —
  // c'est la forme sous laquelle les titres originaux circulent.
  // On compare sur la forme NFD : la tokenisation decompose le hangul en jamos, si
  // bien qu'un littéral composé ne serait pas egal caractere pour caractere. Ce qui
  // compte est que le titre reste UN jeton porteur de sens, pas « 17 » tout seul.
  assert.deepEqual(tokenize('성판17'), ['성판17'.normalize('NFD')]);
  assert.equal(tokenSetScore('성판17', '성판17'), 1);
  assert.ok(tokenize('오징어 게임').length >= 2, 'le coreen reste tokenise');
  assert.ok(tokenize('鬼滅の刃').length > 0, 'le japonais reste');
  assert.ok(tokenize('เด็กใหม่').length > 0, 'le thai reste');
  assert.equal(normalizeTitle('Squid Game (2021)'), 'squidgame', 'le latin est inchange');
});

test('une forme de titre reduite a des chiffres ne vote pas', () => {
  // Le residu « 1717 » matchait tout titre contenant « 17 », et la preference pour le
  // titre le plus court faisait alors choisir « 17 Again » a la place de
  // « Sex Plate 17 » : la cle TMDB de l'utilisateur, en fournissant le titre coreen,
  // faisait PERDRE le bon film.
  assert.equal(titreDiscriminant('Sex Plate 17'), true);
  assert.equal(titreDiscriminant('1717'), false);
  assert.equal(titreDiscriminant('2024'), false);
  assert.deepEqual(formesUtiles(['Sex Plate 17', '1717']), ['Sex Plate 17']);
});

test('faute de mieux, on garde meme une forme faible', () => {
  // Sinon une oeuvre dont on ne connait que « 1717 » deviendrait introuvable : un match
  // faible vaut mieux que ne pas chercher du tout.
  assert.deepEqual(formesUtiles(['1717']), ['1717']);
});

test('le titre original ne fait pas perdre le bon candidat', () => {
  // Le scenario complet, tel qu'il s'est produit : meme liste de resultats, meme
  // seuil, la seule variable est l'ajout du titre coreen.
  const resultats = [
    { title: '17 Again' },
    { title: 'Sex Plate 17' },
    { title: 'Thirty But Seventeen - Still 17' },
  ];
  const ko = '성판17: 남자들의 17가지 성적 판타지';
  const seul = bestMatch(resultats, (r) => r.title, ['Sex Plate 17'], { year: 2017, threshold: 0.75 });
  const avecOriginal = bestMatch(resultats, (r) => r.title, ['Sex Plate 17', ko], { year: 2017, threshold: 0.75 });
  assert.equal(seul?.title, 'Sex Plate 17');
  assert.equal(avecOriginal?.title, 'Sex Plate 17', 'ajouter le titre original ne doit jamais degrader');
});

// ─── Règles de noyau : refuser une AUTRE œuvre sans casser le bruit de release ───
// Portées du fork DexDrama (cas mesurés le 2026-09-13). Voir matching.ts.

test('un mot etranger au noyau signale une autre oeuvre et fait rejeter', () => {
  // « Kiss Me First » est une serie britannique, pas le drama thai « Kiss Me » : tokenSetScore
  // vaut 1.00 (il divise par le plus petit ensemble), seul « first » trahit l'imposteur.
  assert.equal(matchesTitle('Kiss Me First S01 HDTV x264 [i_c]', ['Kiss Me'], { threshold: 0.6 }), false);
  assert.equal(matchesTitle('Kiss Him, Not Me (2015-2018) (Digital) (Shizu)', ['Kiss Me'], { threshold: 0.6 }), false);
});

test('le correctif VoirDrama : un titre court ne happe plus ses homonymes', () => {
  // L'oeuvre « Hope » n'existe pas sur VoirDrama ; sa recherche rendait « Hope on the Street »,
  // « Hope Frozen »… toutes acceptees par l'ancien startsWith. « street »/« frozen » sont etrangers.
  assert.equal(matchesTitle('Hope on the Street', ['Hope'], { threshold: 0.6 }), false);
  assert.equal(matchesTitle('Hope Frozen', ['Hope'], { threshold: 0.6 }), false);
});

test('un film ne peut pas etre un episode de serie', () => {
  // « ER S09E06 One Can Only Hope » : noyau « ER » (jeton trop court), « hope » faisait 1.00.
  assert.equal(matchesTitle('ER S09E06 One Can Only Hope 1080p NF WEB-DL', ['Hope'], { film: true }), false);
  // Sans le flag film, le garde episode ne s'applique pas (c'est une impossibilite propre au film).
  assert.equal(matchesTitle('Squid Game S01E03 1080p', ['Squid Game']), true);
});

test('un noyau sans aucun mot connu (titre seulement dans une enveloppe) est rejete', () => {
  // Doujinshi : « hope » n'apparait que dans « Millions Hope », nom du cercle entre crochets.
  const nom = '(C95) [Millions Hope (龍岡巳葦)] まどかおねえちゃん (魔法少女まどかマギカ)';
  assert.equal(matchesTitle(nom, ['Hope'], { threshold: 0.6 }), false);
});

test('GARDE ANTI-SUR-REJET : la forme Nyaa a enveloppes continue de matcher', () => {
  // La regression a ne surtout pas introduire : [Groupe] ... .mkv est la forme dominante des
  // trackers de fansub. Les enveloppes et l'extension doivent etre retirees AVANT la comparaison.
  assert.equal(matchesTitle('[SubsPlease] Squid Game - 01 (1080p) [ABCD1234].mkv', ['Squid Game'], { threshold: 0.55 }), true);
  assert.equal(matchesTitle('[Beatrice-Raws] Squid Game S01 1080p BluRay', ['Squid Game'], { threshold: 0.55 }), true);
});

test('le bruit de release et les formes alternatives ne font pas rejeter', () => {
  // « Saison 1 », « VOSTFR », « (VF) » sont du bruit ; un mot porte par UNE forme connue est sauf.
  assert.equal(matchesTitle('Squid Game S01 1080p BluRay', ['Squid Game']), true);
  assert.equal(matchesTitle('Goblin Saison 1 VOSTFR', ['Goblin', 'Goblin: The Lonely and Great God'], { threshold: 0.6 }), true);
});

// ─── Corrections post-revue adverse (#2) : éviter les faux négatifs ───

test('« Movie »/« Film » sont du bruit de release, pas un mot etranger', () => {
  // « Your Name Movie » (Kimi no Na wa) : « movie » qualifie l'edition, pas l'oeuvre.
  assert.equal(matchesTitle('Your Name Movie 2016 1080p BluRay', ['Your Name', 'Kimi no Na wa'], { film: true, year: 2016 }), true);
});

test('un titre d episode inline (forme Nyaa « - NN - Titre ») ne fait pas rejeter', () => {
  // Régression à éviter sur notre source principale pour l'asiatique : avant, score 1.00.
  // Le noyau doit se couper au séparateur d'épisode « - 05 », pas garder « The Deadly Game ».
  assert.equal(matchesTitle('[Erai-raws] Alice in Borderland - 05 - The Deadly Game [1080p][HEVC].mkv', ['Alice in Borderland'], { threshold: 0.55 }), true);
});

test('garde-fou : la saison tardive d une serie dont le titre porte une annee reste recevable au niveau matching', () => {
  // La source ne doit PAS passer year pour une serie : « Reply 1988 » (TMDB 2015) porte 1988
  // dans son titre. Ici on prouve que SANS year c'est accepté (le correctif retire year des series).
  assert.equal(matchesTitle('Reply 1988 Saison 1 FRENCH 1080p', ['Reply 1988']), true);
  // Et qu'AVEC year (le bug torznab/digitalcore) c'est rejeté — ce que le correctif supprime.
  assert.equal(matchesTitle('Reply 1988 Saison 1 FRENCH 1080p', ['Reply 1988'], { year: 2015 }), false);
});
