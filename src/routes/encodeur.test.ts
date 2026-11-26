// L'ENCODEUR NE DOIT JAMAIS RECONDUIRE UNE IDENTITE QU'ON NE PROUVE PAS POSSEDER.
//
// Cette route chiffre une configuration en segment. Elle reconduit l'`uid` — ce qui
// relie des traces (et, demain, des profils) a une installation. Reconduire cet uid
// sur la seule foi d'une valeur que l'APPELANT a fournie fait de la route un oracle :
// n'importe qui forge alors un segment valide portant l'uid d'autrui.
//
// Deux barrieres, testees ici sur le VRAI handler (pas une reimplementation) :
//   1. Le precedent vient du CHEMIN, jamais du corps : `_precedent` dans le corps
//      est ignore.
//   2. Il doit etre CHIFFRE par cette instance (donc detenu) : un segment en clair
//      ne prouve rien tant que le chiffrement est disponible.
// Et, mode degrade : sans chiffrement du tout, le clair est la seule forme qui
// existe — on reconduit alors, sinon on casserait le produit sans objet.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleEncoder } from './encodeur';
import { encodeConfig, parseConfig } from '../core/config';

const SECRET = 'secret-de-test-pour-le-chiffrement';

/** Appelle le vrai handler avec un req/res minimal et rend la reponse JSON captee. */
function appeler(params: Record<string, string>, body: unknown): Record<string, unknown> {
  let capte: Record<string, unknown> | undefined;
  const req = { params, body } as never;
  const res = { json: (o: Record<string, unknown>) => { capte = o; } } as never;
  handleEncoder(req, res);
  if (!capte) throw new Error('le handler n a pas repondu');
  return capte;
}

/** Fabrique un segment EN CLAIR (base64url nu) portant les champs voulus. */
function segmentClair(obj: unknown): string {
  return Buffer.from(JSON.stringify(obj), 'utf-8').toString('base64url');
}

function uidDe(reponse: Record<string, unknown>): string | undefined {
  return parseConfig(String(reponse.config || '')).uid;
}

test('un uid pose dans le CORPS (_precedent) n est jamais reconduit', () => {
  process.env.TOKEN_SECRET = SECRET;
  const out = appeler({}, { pseudo: 'pirate', _precedent: segmentClair({ uid: 'deadbeef' }) });
  assert.notEqual(uidDe(out), 'deadbeef');
});

test('un segment EN CLAIR dans le chemin ne reconduit pas l uid quand le chiffrement est dispo', () => {
  process.env.TOKEN_SECRET = SECRET;
  const out = appeler({ config: segmentClair({ uid: 'deadbeef' }) }, { pseudo: 'pirate' });
  assert.notEqual(uidDe(out), 'deadbeef');
});

test('un segment CHIFFRE par cette instance reconduit bien son uid (edition legitime)', () => {
  process.env.TOKEN_SECRET = SECRET;
  const segment = encodeConfig({ uid: 'abcd1234', ad: 'CLE-AD' }); // chiffre car secret present
  const out = appeler({ config: segment }, { pseudo: 'Loo' });
  assert.equal(uidDe(out), 'abcd1234');
});

test('editer avec une sentinelle ne vide pas une cle deja enregistree', () => {
  process.env.TOKEN_SECRET = SECRET;
  const segment = encodeConfig({ uid: 'abcd1234', ad: 'CLE-ALLDEBRID' });
  const out = appeler({ config: segment }, { ad: '••••••••' }); // sentinelle, pas une vraie cle
  assert.equal(parseConfig(String(out.config || '')).ad, 'CLE-ALLDEBRID');
});

test('un uid tire au sort fait 16 hex (8 octets), pas 8 (4 octets)', () => {
  process.env.TOKEN_SECRET = SECRET;
  const out = appeler({}, { pseudo: 'neuf' });
  assert.match(uidDe(out) ?? '', /^[0-9a-f]{16}$/);
});

test('mode degrade : sans chiffrement, un segment en clair reconduit son uid', () => {
  const avant = process.env.TOKEN_SECRET;
  process.env.TOKEN_SECRET = ''; // chiffrement indisponible
  try {
    const out = appeler({ config: segmentClair({ uid: 'abcd1234' }) }, { pseudo: 'Loo' });
    assert.equal(uidDe(out), 'abcd1234');
  } finally {
    if (avant === undefined) delete process.env.TOKEN_SECRET;
    else process.env.TOKEN_SECRET = avant;
  }
});
