import { test } from 'node:test';
import assert from 'node:assert/strict';
import { metaContent, extraireDomaine, compteMastodon, texteProfil, estPageDuSite } from './domain-sync';

// Extraits reels des apercus publics Telegram, releves le 2026-08-13.
const TG_WAWACITY = `<html><head>
<meta property="og:title" content="Wawacity.estate">
<meta property="og:description" content="Communauté officielle Wawacity ✅">
</head></html>`;

const TG_ZT = `<html><head>
<meta property="og:title" content="Zone Telechargement officielle">
<meta property="og:description" content="Communauté officielle de https://zone-telechargement.org/ ✅">
</head></html>`;

test('lit une metadonnee Open Graph', () => {
  assert.equal(metaContent(TG_WAWACITY, 'og:title'), 'Wawacity.estate');
  assert.equal(
    metaContent(TG_ZT, 'og:description'),
    'Communauté officielle de https://zone-telechargement.org/ ✅',
  );
});

test('metadonnee absente -> null, pas une exception', () => {
  assert.equal(metaContent('<html></html>', 'og:title'), null);
  assert.equal(metaContent('<meta property="og:title">', 'og:title'), null);
});

test('extrait le domaine Wawacity depuis le titre du canal', () => {
  assert.equal(extraireDomaine('Wawacity.estate', 'wawacity'), 'https://wawacity.estate');
});

test('extrait le domaine Zone-Telechargement depuis la description', () => {
  assert.equal(
    extraireDomaine('Communauté officielle de https://zone-telechargement.org/ ✅', 'zone-telechargement'),
    'https://zone-telechargement.org',
  );
});

test('le fragment protege contre un domaine tiers', () => {
  // Un canal qui mentionne d'autres sites ne doit pas faire basculer le notre.
  const texte = 'Rejoignez aussi https://autre-site.com et https://wawacity.estate';
  assert.equal(extraireDomaine(texte, 'wawacity'), 'https://wawacity.estate');
  assert.equal(extraireDomaine('Rien que https://autre-site.com', 'wawacity'), null);
});

test('le www et la ponctuation finale sont retires', () => {
  assert.equal(extraireDomaine('www.wawacity.estate.', 'wawacity'), 'https://wawacity.estate');
  assert.equal(extraireDomaine('(https://wawacity.estate)', 'wawacity'), 'https://wawacity.estate');
});

test('un texte sans domaine rend null', () => {
  assert.equal(extraireDomaine('aucune adresse ici', 'wawacity'), null);
  assert.equal(extraireDomaine('', 'wawacity'), null);
});

// Bio reelle du compte https://mamot.fr/@wawacity, relevee le 2026-10-14. Mastodon
// coupe l'affichage du lien en trois <span> : seul le href porte l'adresse d'un bloc.
const MASTODON_WAWACITY = {
  note:
    '<p>Url officielle : <a href="https://www.wawacity.fitness" target="_blank" rel="nofollow noopener" ' +
    'translate="no"><span class="invisible">https://www.</span><span class="">wawacity.fitness</span>' +
    '<span class="invisible"></span></a></p>',
  fields: [] as { name: string; value: string }[],
};

test('compte Mastodon : instance et identifiant', () => {
  assert.deepEqual(compteMastodon('mamot.fr/@wawacity'), { instance: 'mamot.fr', acct: 'wawacity' });
  assert.deepEqual(compteMastodon('https://mamot.fr/@wawacity/'), { instance: 'mamot.fr', acct: 'wawacity' });
  assert.equal(compteMastodon('wawacity'), null);
});

test('extrait le domaine Wawacity depuis la bio Mastodon', () => {
  assert.equal(extraireDomaine(texteProfil(MASTODON_WAWACITY), 'wawacity'), 'https://wawacity.fitness');
});

test('les champs du profil comptent aussi', () => {
  const profil = { note: '<p>Bienvenue</p>', fields: [{ name: 'Site', value: '<a href="https://wawacity.test">x</a>' }] };
  assert.equal(extraireDomaine(texteProfil(profil), 'wawacity'), 'https://wawacity.test');
});

// Page relais reelle de wawacity.cheap, relevee le 2026-12-02 depuis l'hote. Le meme
// domaine rendait le vrai site (82 Ko) au conteneur.
const RELAIS =
  `<html onmouseover="window['location']='//dl-protect.link/redirect.php?url=Lw=='">\n` +
  '<a>Nouveau site: <b>https://zone-telechargement.cheap</b></a>\n</html>';
const REMPLISSAGE = '<a href="?p=series">Series</a>\n'.repeat(1000);

test('une page relais n est pas le site, meme gonflee de scripts', () => {
  assert.equal(estPageDuSite(RELAIS), false);
  assert.equal(estPageDuSite(RELAIS + ' '.repeat(600)), false, 'passait l ancien seuil de 500');
  assert.equal(estPageDuSite(RELAIS + REMPLISSAGE), false, 'la redirection la trahit, quelle que soit la taille');
});

test('une page trop courte ou parquee n est pas le site', () => {
  assert.equal(estPageDuSite(''), false);
  assert.equal(estPageDuSite('<html>' + 'x'.repeat(2000) + '</html>'), false);
  assert.equal(estPageDuSite('<html>this domain is for sale' + REMPLISSAGE), false);
});

test('une vraie page d accueil est acceptee', () => {
  assert.equal(estPageDuSite('<!doctype html><html class="no-js">' + REMPLISSAGE), true);
});
