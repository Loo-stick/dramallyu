// Synchronisation automatique des domaines rotatifs.
//
// Les sites DDL francais changent de domaine plusieurs fois par an, et l'ancien
// devient generalement un domaine PARQUE — il repond 200 avec de la publicite, donc
// une simple sonde de disponibilite ne suffit pas a detecter la bascule. C'est ce qui
// avait rendu Wawacity muet : `wawacity.pro` repondait parfaitement... en servant une
// regie publicitaire.
//
// Chaque site annonce son adresse courante sur son canal Telegram officiel, dont
// l'apercu public (`t.me/s/<canal>`) est lisible sans compte ni cle. Le domaine se
// trouve dans les metadonnees Open Graph du canal :
//
//   Wawacity            og:title       -> « Wawacity.estate »
//   Zone-Telechargement og:description -> « Communaute officielle de https://zone-telechargement.org/ »
//
// Mecanisme repris de wastream (`wastream/services/domain_sync.py`), porte ici en
// version compacte. Les canaux ont ete trouves par AUTO-DECOUVERTE : ils sont
// publies en lien sur les sites eux-memes, pas saisis a la main.
//
// SECONDE SOURCE : MASTODON. Le 2026-09-19, l'apercu Telegram de Wawacity a cesse de
// porter le domaine — la synchro a tourne trois semaines sans rien trouver, pendant que
// le site changeait deux fois d'adresse : le canal est mort. Le compte
// https://mamot.fr/@wawacity annonce chaque changement et affiche l'adresse courante
// dans sa bio, lisible par l'API publique sans compte. Un site peut donc etre suivi
// par Telegram, par Mastodon, ou les deux — Mastodon est alors lu en premier.
//
// GARDE-FOU CENTRAL : on n'ecrit JAMAIS un domaine sans l'avoir teste. Un canal
// piratage, un message mal formule ou une regex trop gourmande casserait sinon une
// source qui fonctionnait tres bien.

import * as fs from 'node:fs';
import * as path from 'node:path';
import { getJson, getText } from './http';
import { makeEndpointConfig } from './endpoint-config';

export type Strategie = 'og:title' | 'og:description';

export interface SiteSuivi {
  /** Canal Telegram, sans le @. */
  canal?: string;
  /** Fragment attendu dans le nom d'hote — evite de retenir un domaine tiers. */
  fragment: string;
  /** Ou lire le domaine dans l'apercu Telegram. Requis avec `canal`. */
  strategie?: Strategie;
  /** Compte Mastodon, « instance/@compte » : le domaine est lu dans sa bio. */
  mastodon?: string;
  /** Fichier de config a mettre a jour (cle `base`). */
  fichier: string;
}

interface ConfigSync {
  actif: boolean;
  intervalleMinutes: number;
  sites: Record<string, SiteSuivi>;
}

const DEFAUTS: ConfigSync = {
  actif: true,
  intervalleMinutes: 360,
  sites: {
    wawacity: {
      // Le canal Telegram `Wawacityofficiel` est mort depuis septembre 2026.
      fragment: 'wawacity',
      mastodon: 'mamot.fr/@wawacity',
      fichier: 'wawacity-endpoints.json',
    },
    zonetelechargement: {
      canal: 'zone_telechargement_officielle',
      fragment: 'zone-telechargement',
      strategie: 'og:description',
      fichier: 'zonetelechargement-endpoints.json',
    },
  },
};

const store = makeEndpointConfig<Record<string, unknown>>(
  'domain-sync.json',
  'DOMAIN_SYNC_CONFIG',
  DEFAUTS as unknown as Record<string, unknown>,
);
export const reloadDomainSync = store.reload;

export function getSyncConfig(): ConfigSync {
  const raw = store.get() as Partial<ConfigSync>;
  return {
    actif: raw.actif !== false,
    intervalleMinutes: Math.max(30, Number(raw.intervalleMinutes) || DEFAUTS.intervalleMinutes),
    sites: { ...DEFAUTS.sites, ...(raw.sites || {}) },
  };
}

function configDir(): string {
  return fs.existsSync('/app/config') ? '/app/config' : path.join(process.cwd(), 'config');
}

/** Contenu d'une balise Open Graph. */
export function metaContent(html: string, propriete: string): string | null {
  const cible = `property="${propriete}"`;
  const at = html.indexOf(cible);
  if (at === -1) return null;
  // La balise complete entoure la propriete : on borne la fenetre de lecture.
  const debutBalise = html.lastIndexOf('<', at);
  const finBalise = html.indexOf('>', at);
  if (debutBalise === -1 || finBalise === -1) return null;
  const balise = html.slice(debutBalise, finBalise);

  const cle = 'content="';
  const k = balise.indexOf(cle);
  if (k === -1) return null;
  const debut = k + cle.length;
  const fin = balise.indexOf('"', debut);
  return fin === -1 ? null : balise.slice(debut, fin);
}

/**
 * Extrait un nom d'hote contenant le fragment attendu.
 *
 * Le fragment est ce qui empeche de retenir n'importe quoi : sur un canal qui parle
 * aussi d'autres sites, seul un hote contenant « wawacity » sera retenu pour Wawacity.
 */
export function extraireDomaine(texte: string, fragment: string): string | null {
  if (!texte) return null;
  const candidats = texte.match(/(?:https?:\/\/)?(?:www\.)?[a-z0-9][a-z0-9-]*\.[a-z0-9.-]*[a-z]{2,}/gi) || [];

  for (const brut of candidats) {
    const nettoye = brut.trim().replace(/[.,;:!?)\]}]+$/, '');
    const avecSchema = /^https?:\/\//i.test(nettoye) ? nettoye : `https://${nettoye}`;
    try {
      const hote = new URL(avecSchema).hostname.toLowerCase();
      if (hote.includes(fragment.toLowerCase())) return `https://${hote.replace(/^www\./, '')}`;
    } catch {
      // Candidat non analysable : on passe au suivant.
    }
  }
  return null;
}

/**
 * Sous cette taille, ce n'est pas l'accueil d'un catalogue. Releve le 2026-12-02 :
 * 82 Ko pour Wawacity, 465 Ko pour Zone-Telechargement, 637 caracteres pour une page
 * relais — que l'ancien seuil de 500 laissait passer.
 */
const TAILLE_MIN_ACCUEIL = 5000;

/** Est-ce l'accueil du site, et non un domaine parque ou une page relais ? */
export function estPageDuSite(html: string): boolean {
  if (html.length < TAILLE_MIN_ACCUEIL) return false;
  const debut = html.slice(0, 4000);
  // Une page relais redirige au premier mouvement de souris, depuis la balise <html>.
  if (/<html[^>]*\sonmouseover=/i.test(debut)) return false;
  return !/sk-park\.php|"mode":"iframe"|domain (?:is )?for sale|parking/i.test(debut);
}

/**
 * Le domaine repond-il vraiment, ET avec le site lui-meme ?
 *
 * Les deux verifications comptent : un domaine parque repond 200 avec de la
 * publicite. Sans ce controle on remplacerait une adresse morte par une autre.
 */
async function domaineValide(url: string): Promise<boolean> {
  const html = await getText(`${url}/`, { timeoutMs: 15000, retries: 1, maxBytes: 2 * 1024 * 1024 });
  return html ? estPageDuSite(html) : false;
}

/** « mamot.fr/@wawacity » -> instance et identifiant, ou null si ce n'en est pas un. */
export function compteMastodon(compte: string): { instance: string; acct: string } | null {
  const m = compte.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '').match(/^([a-z0-9.-]+)\/@([a-z0-9_]+)$/i);
  return m ? { instance: m[1].toLowerCase(), acct: m[2] } : null;
}

interface ProfilMastodon {
  note?: string;
  fields?: { name?: string; value?: string }[];
}

/**
 * Le texte ou chercher le domaine : bio et champs du profil, HTML compris.
 *
 * On garde le HTML expres. Mastodon coupe l'affichage d'un lien en plusieurs <span>
 * (« https://www. » invisible, puis « wawacity.fitness ») : retirer les balises
 * separerait l'adresse en deux, alors que le href la porte d'un seul tenant.
 */
export function texteProfil(profil: ProfilMastodon): string {
  const champs = (profil.fields || []).map((f) => f.value || '');
  return [profil.note || '', ...champs].join(' ');
}

async function domaineMastodon(compte: string, fragment: string): Promise<string | null> {
  const c = compteMastodon(compte);
  if (!c) return null;
  const profil = await getJson<ProfilMastodon>(
    `https://${c.instance}/api/v1/accounts/lookup?acct=${encodeURIComponent(c.acct)}`,
    { timeoutMs: 15000, retries: 1 },
  );
  return profil ? extraireDomaine(texteProfil(profil), fragment) : null;
}

/** Domaine annonce sur Telegram, avec le motif de l'echec quand il n'y en a pas. */
async function domaineTelegram(site: SiteSuivi): Promise<{ trouve: string | null; motif: string }> {
  if (!site.canal || !site.strategie) return { trouve: null, motif: 'aucun canal Telegram' };
  const html = await getText(`https://t.me/s/${site.canal}`, {
    timeoutMs: 20000,
    retries: 1,
    maxBytes: 2 * 1024 * 1024,
  });
  if (!html) return { trouve: null, motif: 'canal Telegram injoignable' };

  const contenu = metaContent(html, site.strategie);
  if (!contenu) return { trouve: null, motif: `metadonnee ${site.strategie} absente` };

  const trouve = extraireDomaine(contenu, site.fragment);
  return { trouve, motif: trouve ? '' : `aucun domaine « ${site.fragment} » dans ${site.strategie}` };
}

function lireBaseActuelle(fichier: string): string | null {
  try {
    const p = path.join(configDir(), fichier);
    if (!fs.existsSync(p)) return null;
    const brut = JSON.parse(fs.readFileSync(p, 'utf-8'));
    return typeof brut.base === 'string' ? brut.base : null;
  } catch {
    return null;
  }
}

function ecrireBase(fichier: string, base: string): boolean {
  try {
    const p = path.join(configDir(), fichier);
    const brut = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf-8')) : {};
    brut.base = base;
    brut._maj_auto = new Date().toISOString();
    fs.writeFileSync(p, `${JSON.stringify(brut, null, 2)}\n`, 'utf-8');
    return true;
  } catch (e) {
    console.error(`[DomainSync] ecriture de ${fichier} impossible : ${(e as Error).message}`);
    return false;
  }
}

export interface ResultatSite {
  site: string;
  ancien: string | null;
  trouve: string | null;
  applique: boolean;
  motif: string;
}

/** Verifie un site et applique le nouveau domaine s'il est different ET valide. */
export async function synchroniserSite(nom: string, site: SiteSuivi): Promise<ResultatSite> {
  const ancien = lireBaseActuelle(site.fichier);
  const base: ResultatSite = { site: nom, ancien, trouve: null, applique: false, motif: '' };

  let trouve = site.mastodon ? await domaineMastodon(site.mastodon, site.fragment) : null;
  if (!trouve && site.canal) {
    const telegram = await domaineTelegram(site);
    if (!telegram.trouve) return { ...base, motif: telegram.motif };
    trouve = telegram.trouve;
  }
  if (!trouve) return { ...base, motif: `aucun domaine « ${site.fragment} » sur ${site.mastodon}` };

  const normaliser = (u: string): string => u.replace(/\/+$/, '').replace(/^https?:\/\/(www\.)?/, '');
  if (ancien && normaliser(ancien) === normaliser(trouve)) {
    return { ...base, trouve, motif: 'deja a jour' };
  }

  // Le controle qui evite de casser une source qui marchait.
  if (!(await domaineValide(trouve))) {
    return { ...base, trouve, motif: 'domaine annonce injoignable ou parque — non applique' };
  }

  const ok = ecrireBase(site.fichier, trouve);
  return {
    ...base,
    trouve,
    applique: ok,
    motif: ok ? `mis a jour : ${ancien ?? '(vide)'} -> ${trouve}` : 'echec d ecriture',
  };
}

export async function synchroniserTout(): Promise<ResultatSite[]> {
  const cfg = getSyncConfig();
  const resultats: ResultatSite[] = [];

  for (const [nom, site] of Object.entries(cfg.sites)) {
    try {
      const r = await synchroniserSite(nom, site);
      resultats.push(r);
      const prefixe = r.applique ? '[DomainSync] CHANGEMENT' : '[DomainSync]';
      console.log(`${prefixe} ${nom} : ${r.motif}`);
    } catch (e) {
      resultats.push({
        site: nom,
        ancien: null,
        trouve: null,
        applique: false,
        motif: (e as Error).message.slice(0, 120),
      });
    }
  }
  return resultats;
}

let minuterie: NodeJS.Timeout | null = null;
let dernierResultat: { horodatage: number; resultats: ResultatSite[] } | null = null;

export function dernierEtat(): { horodatage: number; resultats: ResultatSite[] } | null {
  return dernierResultat;
}

/** Demarre la synchronisation periodique. Le premier passage est differe. */
export function demarrerDomainSync(): void {
  const cfg = getSyncConfig();
  if (!cfg.actif) {
    console.log('[DomainSync] desactive dans config/domain-sync.json');
    return;
  }

  const executer = async (): Promise<void> => {
    const resultats = await synchroniserTout();
    dernierResultat = { horodatage: Date.now(), resultats };
  };

  // Differe de 30 s : le demarrage sert a repondre aux requetes, pas a interroger
  // Telegram. Et `unref` empeche cette minuterie de retenir le processus.
  const demarrage = setTimeout(() => void executer(), 30_000);
  demarrage.unref();

  minuterie = setInterval(() => void executer(), cfg.intervalleMinutes * 60_000);
  minuterie.unref();
  console.log(`[DomainSync] actif, verification toutes les ${cfg.intervalleMinutes} min`);
}

/** Declenchement manuel depuis la page admin. */
export async function synchroniserMaintenant(): Promise<ResultatSite[]> {
  const resultats = await synchroniserTout();
  dernierResultat = { horodatage: Date.now(), resultats };
  return resultats;
}
