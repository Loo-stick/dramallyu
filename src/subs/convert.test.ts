import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as zlib from 'node:zlib';
import { toVtt, srtToVtt, assToVtt, detectFormat, decodeText, maybeGunzip, deballerEnveloppeJson } from './convert';

const SRT = `1
00:00:01,000 --> 00:00:03,500
Bonjour

2
00:00:04,000 --> 00:00:06,000
Au revoir
`;

const ASS = `[Script Info]
Title: Test

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:03.50,Default,,0,0,0,,{\\an8}Bonjour
Dialogue: 0,0:00:04.00,0:00:06.00,Default,,0,0,0,,Ligne un\\NLigne deux
`;

test('SRT vers VTT : virgules converties en points', () => {
  const vtt = srtToVtt(SRT);
  assert.ok(vtt.startsWith('WEBVTT'));
  assert.ok(vtt.includes('00:00:01.000 --> 00:00:03.500'));
  assert.ok(!vtt.includes(','), 'aucune virgule ne doit rester dans les horodatages');
  assert.ok(vtt.includes('Bonjour'));
});

test('ASS vers VTT : balises de style retirees, sauts de ligne convertis', () => {
  const vtt = assToVtt(ASS);
  assert.ok(vtt.startsWith('WEBVTT'));
  assert.ok(vtt.includes('00:00:01.000 --> 00:00:03.500'));
  assert.ok(vtt.includes('Bonjour'));
  assert.ok(!vtt.includes('{\\an8}'), 'les balises ASS doivent disparaitre');
  assert.ok(vtt.includes('Ligne un\nLigne deux'), '\\N doit devenir un vrai saut de ligne');
});

test("ASS : l'ordre des colonnes est lu dans la ligne Format", () => {
  const reordered = `[Events]
Format: Start, End, Text
Dialogue: 0:00:02.00,0:00:05.00,Texte deplace
`;
  const vtt = assToVtt(reordered);
  assert.ok(vtt.includes('00:00:02.000 --> 00:00:05.000'));
  assert.ok(vtt.includes('Texte deplace'));
});

test('detection du format par le contenu, pas par l extension', () => {
  assert.equal(detectFormat(SRT), 'srt');
  assert.equal(detectFormat(ASS), 'ass');
  assert.equal(detectFormat('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nX'), 'vtt');
  assert.equal(detectFormat('nawak binaire '), 'inconnu');
});

test('toVtt rend null sur un contenu illisible (piste chiffree KissKH)', () => {
  assert.equal(toVtt(Buffer.from('U2FsdGVkX1+chiffre+illisible', 'utf-8')), null);
});

test('toVtt decompresse le gzip (OpenSubtitles legacy)', () => {
  const gz = zlib.gzipSync(Buffer.from(SRT, 'utf-8'));
  const vtt = toVtt(gz);
  assert.ok(vtt?.startsWith('WEBVTT'));
  assert.ok(vtt?.includes('Bonjour'));
});

test('maybeGunzip laisse passer un contenu non compresse', () => {
  const plain = Buffer.from('WEBVTT', 'utf-8');
  assert.equal(maybeGunzip(plain).toString(), 'WEBVTT');
});

test('decodeText retire le BOM', () => {
  const withBom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('WEBVTT', 'utf-8')]);
  assert.equal(decodeText(withBom), 'WEBVTT');
});

test('decodeText retombe sur latin1 quand l UTF-8 casse', () => {
  // "Précédemment" en latin1 : invalide en UTF-8.
  const latin1 = Buffer.from('Pr\xe9c\xe9demment dans la s\xe9rie', 'latin1');
  assert.ok(decodeText(latin1).includes('Précédemment'));
});


test('l enveloppe JSON de KissKH est defaite avant toute conversion', () => {
  // FORME REELLE de `….fr.txt2` : une CHAINE JSON contenant un SRT, `\r\n` compris. Lue
  // telle quelle, c est un fichier de 137 Ko tenant sur trois lignes — `detectFormat` y
  // voyait bien du SRT (les horodatages sont en clair), et le televiseur recevait UNE
  // replique geante, donc rien a afficher.
  const enveloppe = JSON.stringify('1\r\n00:01:03,863 --> 00:01:05,995\r\nBonjour.\r\n');
  assert.ok(enveloppe.startsWith('"'));
  const vtt = toVtt(Buffer.from(enveloppe, 'utf-8'));
  assert.ok(vtt);
  assert.ok(vtt.includes('00:01:03.863 --> 00:01:05.995'));
  assert.ok(vtt.includes('Bonjour.'));
  // Le fichier a de VRAIS sauts de ligne : c est tout l objet de la correction.
  assert.ok(vtt.split('\n').length > 3);
});

test('un sous-titre ordinaire n est jamais confondu avec une enveloppe', () => {
  assert.equal(deballerEnveloppeJson('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nSalut'), 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nSalut');
  // Un fichier qui commence par un guillemet mais n est pas du JSON reste intact.
  assert.equal(deballerEnveloppeJson('"Ceci n est pas du JSON'), '"Ceci n est pas du JSON');
  // Un JSON qui n est pas une CHAINE non plus.
  assert.equal(deballerEnveloppeJson('{"a":1}'), '{"a":1}');
});
